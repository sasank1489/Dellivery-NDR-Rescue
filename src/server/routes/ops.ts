import { Hono } from 'hono';
import { redactPiiForLogs, sha256Hex } from '../../shared/pii.ts';
import type {
  ActionType,
  ConversationState,
  Language,
  PendingAction,
  ReasonCode,
} from '../../shared/types.ts';
import {
  BrandConfigSchema,
  HumanReplySchema,
  OperatorActionSchema,
} from '../../shared/types.ts';
import { processCustomerTurn } from '../agent/engine.ts';
import { generateOpaqueId } from '../crypto.ts';
import { buildQuotaExceededBody, isD1QuotaError } from '../db-errors.ts';
import type { Env } from '../env.ts';
import { getCachedDashboardMetrics, invalidateMetricsCache } from '../services/analytics.ts';
import { getAuthenticatedSession, type OpsSession } from '../services/auth.ts';
import {
  DEFAULT_TENANT_ID,
  ensureDefaultTenant,
  pollNdrBatch,
  reconcileUncertainWrites,
  runReminderAndEscalationSweep,
  syncConfirmedShipmentMetadata,
} from '../services/poller.ts';
import { createDefaultTmsClient } from '../tms/factory.ts';

type OpsVars = { session: OpsSession };

export const opsRoutes = new Hono<{ Bindings: Env; Variables: OpsVars }>();

// Protect ops routes with demo session auth
opsRoutes.use('*', async (c, next) => {
  await ensureDefaultTenant(c.env.DB);
  const session = await getAuthenticatedSession(c);
  if (!session) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  c.set('session', session);
  await next();
});

opsRoutes.get('/dashboard', async (c) => {
  const session = c.get('session');
  try {
    const forceRefresh = c.req.query('refresh') === '1';
    const result = await getCachedDashboardMetrics(c.env.DB, session.tenantId, { forceRefresh });
    let sync = null;
    if (!result.stale) {
      try {
        sync = await c.env.DB.prepare(
          `SELECT next_page, last_polled_at, last_ndr_count, last_error FROM sync_state WHERE tenant_id = ?1`
        )
          .bind(session.tenantId)
          .first();
      } catch (err) {
        if (!isD1QuotaError(err)) throw err;
      }
    }

    return c.json({
      metrics: result.metrics,
      updatedAt: result.updatedAt,
      cached: result.cached,
      stale: result.stale,
      sync: sync ?? null,
      mode: c.env.TMS_MODE || 'mock',
    });
  } catch (err) {
    if (isD1QuotaError(err)) {
      const q = buildQuotaExceededBody();
      c.header('Retry-After', String(q.retryAfterSeconds));
      return c.json(q.body, q.status);
    }
    console.error('Dashboard error:', err instanceof Error ? err.message : err);
    return c.json(
      { error: 'Failed to load dashboard metrics' },
      500
    );
  }
});

opsRoutes.post('/sync', async (c) => {
  const session = c.get('session');
  const pollRes = await pollNdrBatch(c.env, session.tenantId);
  const sweepRes = await runReminderAndEscalationSweep(c.env, session.tenantId);
  const reconcileRes = await reconcileUncertainWrites(c.env, session.tenantId);
  if (pollRes.createdConversations > 0 || sweepRes.escalated > 0 || reconcileRes.reconciled > 0) {
    invalidateMetricsCache(session.tenantId);
  }
  return c.json({ poll: pollRes, reminders: sweepRes, reconcile: reconcileRes });
});

function parsePagination(pageRaw: string | undefined, pageSizeRaw: string | undefined, defaultSize = 25, maxSize = 100) {
  const pageNum = Number(pageRaw ?? '1');
  const sizeNum = Number(pageSizeRaw ?? String(defaultSize));
  const page = Number.isInteger(pageNum) && pageNum >= 1 ? pageNum : 1;
  const pageSize =
    Number.isInteger(sizeNum) && sizeNum >= 1 ? Math.min(sizeNum, maxSize) : defaultSize;
  const offset = (page - 1) * pageSize;
  return { page, pageSize, offset };
}

opsRoutes.get('/shipments', async (c) => {
  const session = c.get('session');
  const q = (c.req.query('q') || '').trim();
  const status = (c.req.query('status') || '').trim();
  const brand = (c.req.query('brand') || '').trim();
  const reason = (c.req.query('reason') || '').trim();
  const language = (c.req.query('language') || '').trim();
  const { page, pageSize, offset } = parsePagination(
    c.req.query('page'),
    c.req.query('page_size'),
    25,
    100
  );

  const clauses = ['s.tenant_id = ?1'];
  const binds: unknown[] = [session.tenantId];
  let idx = 2;

  if (q) {
    clauses.push(`(s.awb LIKE ?${idx} OR s.customer_name LIKE ?${idx} OR s.address_city LIKE ?${idx})`);
    binds.push(`%${q}%`);
    idx++;
  }
  if (status) {
    clauses.push(`s.status = ?${idx}`);
    binds.push(status);
    idx++;
  }
  if (brand) {
    clauses.push(`s.brand = ?${idx}`);
    binds.push(brand);
    idx++;
  }
  if (reason) {
    clauses.push(`s.reason_code = ?${idx}`);
    binds.push(reason);
    idx++;
  }
  if (language) {
    clauses.push(`COALESCE(c.language, s.preferred_language, 'en') = ?${idx}`);
    binds.push(language);
    idx++;
  }

  const whereSql = clauses.join(' AND ');
  const countSql = `
    SELECT COUNT(*) AS total
    FROM shipments s
    LEFT JOIN conversations c ON c.shipment_id = s.id AND c.is_eval = 0
    WHERE ${whereSql}
  `;
  const dataSql = `
    SELECT s.*, c.id AS conversation_id, c.state AS conversation_state,
           c.language AS conversation_language, c.human_takeover, c.opted_out
    FROM shipments s
    LEFT JOIN conversations c ON c.shipment_id = s.id AND c.is_eval = 0
    WHERE ${whereSql}
    ORDER BY s.updated_at DESC, s.awb ASC
    LIMIT ?${idx} OFFSET ?${idx + 1}
  `;

  const [countRow, result] = await Promise.all([
    c.env.DB.prepare(countSql).bind(...binds).first<{ total: number }>(),
    c.env.DB.prepare(dataSql).bind(...binds, pageSize, offset).all(),
  ]);
  const total = countRow?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return c.json({
    data: result.results,
    pagination: {
      page,
      page_size: pageSize,
      total,
      total_pages: totalPages,
      has_next: page < totalPages,
      has_prev: page > 1,
    },
  });
});

opsRoutes.get('/shipments/:awb', async (c) => {
  const session = c.get('session');
  const awb = c.req.param('awb');
  const shipment = await c.env.DB.prepare(
    `SELECT * FROM shipments WHERE tenant_id = ?1 AND awb = ?2`
  )
    .bind(session.tenantId, awb)
    .first();

  if (!shipment) {
    return c.json({ error: 'Shipment not found' }, 404);
  }

  const conversation = await c.env.DB.prepare(
    `SELECT id, awb, language, state, human_takeover, opted_out, reminder_sent_at, escalated_at, created_at, updated_at
     FROM conversations WHERE tenant_id = ?1 AND awb = ?2 AND is_eval = 0 LIMIT 1`
  )
    .bind(session.tenantId, awb)
    .first<{ id: string }>();

  const [timeline, idempotency, messages] = await Promise.all([
    c.env.DB.prepare(
      `SELECT * FROM timeline_events WHERE tenant_id = ?1 AND awb = ?2 ORDER BY created_at ASC`
    )
      .bind(session.tenantId, awb)
      .all(),
    c.env.DB.prepare(
      `SELECT key, action, status, attempts, error_message, created_at, updated_at
       FROM idempotency_keys WHERE tenant_id = ?1 AND awb = ?2 ORDER BY created_at DESC`
    )
      .bind(session.tenantId, awb)
      .all(),
    conversation
      ? c.env.DB.prepare(
          `SELECT id, sender, body, intent, created_at FROM messages
           WHERE conversation_id = ?1 ORDER BY created_at ASC`
        )
          .bind(conversation.id)
          .all()
      : Promise.resolve({ results: [] }),
  ]);

  return c.json({
    shipment,
    conversation: conversation ?? null,
    messages: messages.results,
    timeline: timeline.results,
    idempotency: idempotency.results,
  });
});

opsRoutes.get('/conversations', async (c) => {
  const session = c.get('session');
  const state = (c.req.query('state') || '').trim();
  const q = (c.req.query('q') || '').trim();
  const { page, pageSize, offset } = parsePagination(
    c.req.query('page'),
    c.req.query('page_size'),
    25,
    100
  );

  const clauses = ['c.tenant_id = ?1', 'c.is_eval = 0'];
  const binds: unknown[] = [session.tenantId];
  let idx = 2;

  if (state) {
    clauses.push(`c.state = ?${idx}`);
    binds.push(state);
    idx++;
  }
  if (q) {
    clauses.push(`(c.awb LIKE ?${idx} OR s.customer_name LIKE ?${idx} OR s.brand LIKE ?${idx})`);
    binds.push(`%${q}%`);
    idx++;
  }

  const whereSql = clauses.join(' AND ');
  const countSql = `
    SELECT COUNT(*) AS total
    FROM conversations c
    LEFT JOIN shipments s ON s.id = c.shipment_id
    WHERE ${whereSql}
  `;
  const dataSql = `
    SELECT c.id, c.awb, c.language, c.state, c.human_takeover, c.opted_out, c.assigned_operator,
           c.updated_at, s.brand, s.reason_code, s.customer_name, s.cod_amount,
           s.payment_mode, s.address_city, s.address_pincode, s.status AS shipment_status
    FROM conversations c
    LEFT JOIN shipments s ON s.id = c.shipment_id
    WHERE ${whereSql}
    ORDER BY c.updated_at DESC, c.id ASC
    LIMIT ?${idx} OFFSET ?${idx + 1}
  `;

  const [countRow, res] = await Promise.all([
    c.env.DB.prepare(countSql).bind(...binds).first<{ total: number }>(),
    c.env.DB.prepare(dataSql).bind(...binds, pageSize, offset).all(),
  ]);
  const total = countRow?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return c.json({
    data: res.results,
    pagination: {
      page,
      page_size: pageSize,
      total,
      total_pages: totalPages,
      has_next: page < totalPages,
      has_prev: page > 1,
    },
  });
});

opsRoutes.get('/conversations/:id', async (c) => {
  const session = c.get('session');
  const id = c.req.param('id');
  const conv = await c.env.DB.prepare(
    `SELECT c.id, c.awb, c.language, c.state, c.human_takeover, c.opted_out,
            c.assigned_operator, c.pending_action_json, c.reminder_sent_at,
            c.escalated_at, c.resolved_at, c.resolution_outcome, c.created_at, c.updated_at,
            s.brand, s.reason_code, s.customer_name, s.customer_phone_masked, s.cod_amount,
            s.address_city, s.address_pincode, s.status AS shipment_status
     FROM conversations c
     LEFT JOIN shipments s ON s.id = c.shipment_id
     WHERE c.id = ?1 AND c.tenant_id = ?2`
  )
    .bind(id, session.tenantId)
    .first();

  if (!conv) return c.json({ error: 'Conversation not found' }, 404);

  const messages = await c.env.DB.prepare(
    `SELECT id, sender, body, intent, created_at FROM messages
     WHERE conversation_id = ?1 AND tenant_id = ?2 ORDER BY created_at ASC`
  )
    .bind(id, session.tenantId)
    .all();

  return c.json({ conversation: conv, messages: messages.results });
});

// Customer-facing simulator message endpoint (runs full AI agent pipeline)
opsRoutes.post('/conversations/:id/customer-message', async (c) => {
  const session = c.get('session');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = HumanReplySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid message text' }, 400);

  const conv = await c.env.DB.prepare(
    `SELECT c.*, s.brand, s.reason_code, s.customer_name, s.cod_amount, s.address_city,
            b.allowed_actions
     FROM conversations c
     LEFT JOIN shipments s ON s.id = c.shipment_id
     LEFT JOIN brands b ON b.tenant_id = c.tenant_id AND b.name = s.brand
     WHERE c.id = ?1 AND c.tenant_id = ?2`
  )
    .bind(id, session.tenantId)
    .first<{
      id: string;
      tenant_id: string;
      awb: string;
      shipment_id: string;
      language: Language;
      state: ConversationState;
      pending_action_json: string | null;
      opted_out: number;
      human_takeover: number;
      brand: string | null;
      reason_code: ReasonCode | null;
      customer_name: string | null;
      cod_amount: number | null;
      address_city: string | null;
      allowed_actions: string | null;
    }>();

  if (!conv) return c.json({ error: 'Conversation not found' }, 404);

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, created_at)
     VALUES (?1, ?2, ?3, 'customer', ?4, ?5, ?6)`
  )
    .bind(generateOpaqueId('msg'), id, session.tenantId, parsed.data.text, redactPiiForLogs(parsed.data.text), now)
    .run();

  await c.env.DB.prepare(
    `UPDATE conversations SET last_customer_message_at = ?1, updated_at = ?1 WHERE id = ?2`
  )
    .bind(now, id)
    .run();

  // Pause AI replies when human operator has taken over
  if (conv.human_takeover) {
    return c.json({
      pausedForHuman: true,
      reply: null,
      note: 'AI paused — human operator is handling this conversation.',
    });
  }

  let pendingAction: PendingAction | null = null;
  let awaitingPinFix: { line1: string; landmark: string; city: string } | null = null;
  if (conv.pending_action_json) {
    try {
      const raw = JSON.parse(conv.pending_action_json) as Record<string, unknown>;
      if (raw._pinFix) {
        awaitingPinFix = raw._pinFix as { line1: string; landmark: string; city: string };
        if (raw._pending) {
          pendingAction = raw._pending as unknown as PendingAction;
        }
      } else {
        pendingAction = raw as unknown as PendingAction;
      }
    } catch {
      pendingAction = null;
    }
  }

  let allowedActions: ActionType[] | undefined;
  if (conv.allowed_actions) {
    try {
      allowedActions = JSON.parse(conv.allowed_actions) as ActionType[];
    } catch {
      allowedActions = undefined;
    }
  }

  const tms = await createDefaultTmsClient(c.env, session.tenantId);
  const output = await processCustomerTurn({
    ctx: {
      id: conv.id,
      tenantId: conv.tenant_id,
      awb: conv.awb,
      brand: conv.brand ?? 'Dellivery Brand',
      reasonCode: conv.reason_code ?? 'CUSTOMER_NOT_REACHABLE',
      customerName: conv.customer_name ?? undefined,
      codAmount: conv.cod_amount ?? undefined,
      city: conv.address_city ?? undefined,
      language: conv.language,
      state: conv.state,
      pendingAction,
      awaitingPinFix,
      optedOut: Boolean(conv.opted_out),
      humanTakeover: false,
      allowedActions,
    },
    text: parsed.data.text,
    tms,
    env: c.env,
    useWorkersAi: true,
  });

  const storedPending = output.awaitingPinFix
    ? JSON.stringify({ _pinFix: output.awaitingPinFix, _pending: output.pendingAction ?? undefined })
    : output.pendingAction
      ? JSON.stringify(output.pendingAction)
      : null;
  const isResolved = ['resolved_rescued', 'resolved_rto', 'opted_out', 'closed_politely'].includes(
    output.nextState
  );

  await c.env.DB.prepare(
    `UPDATE conversations SET
       language = ?1, state = ?2, pending_action_json = ?3,
       opted_out = ?4, last_agent_message_at = CASE WHEN ?5 != '' THEN ?6 ELSE last_agent_message_at END,
       resolved_at = CASE WHEN ?7 = 1 AND resolved_at IS NULL THEN ?6 ELSE resolved_at END,
       resolution_outcome = COALESCE(?8, resolution_outcome),
       updated_at = ?6
     WHERE id = ?9`
  )
    .bind(
      output.language,
      output.nextState,
      storedPending,
      output.nextState === 'opted_out' ? 1 : conv.opted_out,
      output.reply,
      now,
      isResolved ? 1 : 0,
      output.actionSucceeded && output.actionExecuted ? output.actionExecuted : null,
      conv.id
    )
    .run();

  if (output.actionExecuted === 'opt_out') {
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO opt_outs (id, tenant_id, awb, source, created_at) VALUES (?1,?2,?3,'customer_stop',?4)`
    )
      .bind(generateOpaqueId('opt'), session.tenantId, conv.awb, now)
      .run();
  }

  const actionsToSync =
    output.executedActions && output.executedActions.length > 0
      ? output.executedActions.filter((a) => a.succeeded)
      : output.actionSucceeded && output.actionExecuted
        ? [{ action: output.actionExecuted, succeeded: true, payload: output.actionPayload }]
        : [];

  for (const act of actionsToSync) {
    const payload = act.payload as { city?: string; pincode?: string } | undefined;
    await syncConfirmedShipmentMetadata(c.env.DB, {
      tenantId: session.tenantId,
      awb: conv.awb,
      action: act.action,
      addressCity: act.action === 'address_update' ? (payload?.city ?? null) : null,
      addressPincode: act.action === 'address_update' ? (payload?.pincode ?? null) : null,
      paymentMode: act.action === 'prepaid' ? 'PREPAID' : null,
      now,
    });
    await c.env.DB.prepare(
      `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
       VALUES (?1,?2,?3,?4,?5,'agent',?6,?7)`
    )
      .bind(
        generateOpaqueId('tl'),
        session.tenantId,
        conv.awb,
        conv.id,
        `action.${act.action}`,
        `TMS confirmed ${act.action}`,
        now
      )
      .run();
  }
  const failedActions = (output.executedActions ?? []).filter((a) => !a.succeeded);
  for (const act of failedActions) {
    const safeError = redactPiiForLogs(String(act.error || 'unconfirmed')).slice(0, 120);
    await c.env.DB.prepare(
      `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
       VALUES (?1,?2,?3,?4,?5,'agent',?6,?7)`
    )
      .bind(
        generateOpaqueId('tl'),
        session.tenantId,
        conv.awb,
        conv.id,
        `action.failed.${act.action}`,
        `TMS ${act.action} did not confirm (${safeError})`,
        now
      )
      .run();
  }
  if (actionsToSync.length > 0 || failedActions.length > 0) {
    invalidateMetricsCache(session.tenantId);
  }

  if (output.reply) {
    await c.env.DB.prepare(
      `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, intent, created_at)
       VALUES (?1,?2,?3,'agent',?4,?4,?5,?6)`
    )
      .bind(generateOpaqueId('msg'), conv.id, session.tenantId, output.reply, output.intent, now)
      .run();
  }

  return c.json({
    reply: output.reply,
    intent: output.intent,
    state: output.nextState,
    language: output.language,
    actionExecuted: output.actionExecuted,
    actionSucceeded: output.actionSucceeded,
    paymentLink: output.paymentLink,
  });
});

// Human Takeover controls
opsRoutes.post('/conversations/:id/takeover', async (c) => {
  const session = c.get('session');
  const id = c.req.param('id');
  const now = new Date().toISOString();
  const conv = await c.env.DB.prepare(
    `SELECT awb FROM conversations WHERE id = ?1 AND tenant_id = ?2`
  )
    .bind(id, session.tenantId)
    .first<{ awb: string }>();
  if (!conv) return c.json({ error: 'Conversation not found' }, 404);

  await c.env.DB.prepare(
    `UPDATE conversations SET human_takeover = 1, assigned_operator = ?1, updated_at = ?2 WHERE id = ?3`
  )
    .bind(session.email, now, id)
    .run();
  await c.env.DB.prepare(
    `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
     VALUES (?1,?2,?3,?4,'human.takeover',?5,'Operator took over conversation (AI paused)',?6)`
  )
    .bind(generateOpaqueId('tl'), session.tenantId, conv.awb, id, session.email, now)
    .run();

  return c.json({ ok: true, human_takeover: true });
});

opsRoutes.post('/conversations/:id/resume', async (c) => {
  const session = c.get('session');
  const id = c.req.param('id');
  const now = new Date().toISOString();
  const conv = await c.env.DB.prepare(
    `SELECT awb FROM conversations WHERE id = ?1 AND tenant_id = ?2`
  )
    .bind(id, session.tenantId)
    .first<{ awb: string }>();
  if (!conv) return c.json({ error: 'Conversation not found' }, 404);

  await c.env.DB.prepare(
    `UPDATE conversations SET human_takeover = 0, updated_at = ?1 WHERE id = ?2`
  )
    .bind(now, id)
    .run();
  await c.env.DB.prepare(
    `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
     VALUES (?1,?2,?3,?4,'human.resumed',?5,'AI handling resumed by operator',?6)`
  )
    .bind(generateOpaqueId('tl'), session.tenantId, conv.awb, id, session.email, now)
    .run();

  return c.json({ ok: true, human_takeover: false });
});

opsRoutes.post('/conversations/:id/reply', async (c) => {
  const session = c.get('session');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = HumanReplySchema.safeParse(body);
  if (!parsed.success) return c.json({ error: 'Invalid reply text' }, 400);

  const conv = await c.env.DB.prepare(
    `SELECT awb, opted_out FROM conversations WHERE id = ?1 AND tenant_id = ?2`
  )
    .bind(id, session.tenantId)
    .first<{ awb: string; opted_out: number }>();
  if (!conv) return c.json({ error: 'Conversation not found' }, 404);
  if (conv.opted_out) {
    return c.json({ error: 'Customer opted out (STOP). Outbound messages are suppressed.' }, 409);
  }

  const now = new Date().toISOString();
  await c.env.DB.prepare(
    `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, intent, created_at)
     VALUES (?1,?2,?3,'operator',?4,?5,'operator_reply',?6)`
  )
    .bind(generateOpaqueId('msg'), id, session.tenantId, parsed.data.text, redactPiiForLogs(parsed.data.text), now)
    .run();
  await c.env.DB.prepare(
    `UPDATE conversations SET human_takeover = 1, assigned_operator = ?1, last_agent_message_at = ?2, updated_at = ?2 WHERE id = ?3`
  )
    .bind(session.email, now, id)
    .run();
  await c.env.DB.prepare(
    `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
     VALUES (?1,?2,?3,?4,'operator.message',?5,'Operator sent manual reply',?6)`
  )
    .bind(generateOpaqueId('tl'), session.tenantId, conv.awb, id, session.email, now)
    .run();

  return c.json({ ok: true });
});

opsRoutes.post('/conversations/:id/action', async (c) => {
  const session = c.get('session');
  const id = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = OperatorActionSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid operator action', details: parsed.error.flatten() }, 400);
  }

  const conv = await c.env.DB.prepare(
    `SELECT awb, shipment_id FROM conversations WHERE id = ?1 AND tenant_id = ?2`
  )
    .bind(id, session.tenantId)
    .first<{ awb: string; shipment_id: string }>();
  if (!conv) return c.json({ error: 'Conversation not found' }, 404);

  const tms = await createDefaultTmsClient(c.env, session.tenantId);
  const digest = (await sha256Hex(JSON.stringify(parsed.data))).slice(0, 12);
  const key = `ops:${session.tenantId}:${id}:${parsed.data.action}:${digest}`;

  let result;
  if (parsed.data.action === 'reattempt') {
    result = await tms.scheduleReattempt(conv.awb, parsed.data, key);
  } else if (parsed.data.action === 'address_update') {
    const pin = await tms.checkPincode(parsed.data.pincode);
    if (!pin.serviceable) {
      return c.json({ error: `Pincode ${parsed.data.pincode} is not serviceable` }, 400);
    }
    result = await tms.updateAddress(conv.awb, parsed.data, key);
  } else if (parsed.data.action === 'prepaid') {
    result = await tms.convertToPrepaid(conv.awb, key);
  } else if (parsed.data.action === 'rto') {
    result = await tms.markRto(conv.awb, parsed.data.reason, key);
  } else {
    result = await tms.optOut(conv.awb, key);
  }

  if (!result.ok) {
    return c.json({ error: result.error ?? 'TMS action failed' }, 502);
  }

  const now = new Date().toISOString();
  const nextState =
    parsed.data.action === 'rto'
      ? 'resolved_rto'
      : parsed.data.action === 'opt_out'
        ? 'opted_out'
        : 'resolved_rescued';

  await c.env.DB.prepare(
    `UPDATE conversations SET state = ?1, opted_out = CASE WHEN ?2 = 'opt_out' THEN 1 ELSE opted_out END,
       resolved_at = COALESCE(resolved_at, ?3), resolution_outcome = ?2, updated_at = ?3 WHERE id = ?4`
  )
    .bind(nextState, parsed.data.action, now, id)
    .run();

  await syncConfirmedShipmentMetadata(c.env.DB, {
    tenantId: session.tenantId,
    awb: conv.awb,
    action: parsed.data.action,
    addressCity: parsed.data.action === 'address_update' ? parsed.data.city : null,
    addressPincode: parsed.data.action === 'address_update' ? parsed.data.pincode : null,
    paymentMode: parsed.data.action === 'prepaid' ? 'PREPAID' : null,
    now,
  });
  invalidateMetricsCache(session.tenantId);

  await c.env.DB.prepare(
    `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8)`
  )
    .bind(
      generateOpaqueId('tl'),
      session.tenantId,
      conv.awb,
      id,
      `operator.${parsed.data.action}`,
      session.email,
      `Operator executed ${parsed.data.action} via TMS`,
      now
    )
    .run();

  return c.json({ ok: true, result });
});

opsRoutes.get('/brands', async (c) => {
  const session = c.get('session');
  const rows = await c.env.DB.prepare(
    `SELECT * FROM brands WHERE tenant_id = ?1 ORDER BY name ASC`
  )
    .bind(session.tenantId)
    .all<{
      id: string;
      tenant_id: string;
      name: string;
      tone: string;
      allowed_languages: string;
      allowed_actions: string;
      avg_rto_cost_inr: number;
      updated_at: string;
    }>();

  return c.json({
    data: rows.results.map((r) => ({
      ...r,
      allowed_languages: JSON.parse(r.allowed_languages),
      allowed_actions: JSON.parse(r.allowed_actions),
    })),
  });
});

opsRoutes.put('/brands/:name', async (c) => {
  const session = c.get('session');
  const name = decodeURIComponent(c.req.param('name'));
  const body = await c.req.json().catch(() => null);
  const parsed = BrandConfigSchema.safeParse({ ...(body || {}), name });
  if (!parsed.success) {
    return c.json({ error: 'Invalid brand configuration' }, 400);
  }
  const now = new Date().toISOString();
  const id = `brd_${session.tenantId}_${name.toLowerCase().replace(/\s+/g, '_')}`;
  await c.env.DB.prepare(
    `INSERT INTO brands (id, tenant_id, name, tone, allowed_languages, allowed_actions, avg_rto_cost_inr, updated_at)
     VALUES (?1,?2,?3,?4,?5,?6,?7,?8)
     ON CONFLICT(tenant_id, name) DO UPDATE SET
       tone = excluded.tone,
       allowed_languages = excluded.allowed_languages,
       allowed_actions = excluded.allowed_actions,
       avg_rto_cost_inr = excluded.avg_rto_cost_inr,
       updated_at = excluded.updated_at`
  )
    .bind(
      id,
      session.tenantId,
      parsed.data.name,
      parsed.data.tone,
      JSON.stringify(parsed.data.allowed_languages),
      JSON.stringify(parsed.data.allowed_actions),
      parsed.data.avg_rto_cost_inr,
      now
    )
    .run();

  return c.json({ ok: true });
});

opsRoutes.get('/analytics/evals', async (c) => {
  const session = c.get('session');
  const runs = await c.env.DB.prepare(
    `SELECT id, total_cases, passed_cases, accuracy, report_json, created_at
     FROM eval_runs WHERE tenant_id = ?1 ORDER BY created_at DESC LIMIT 10`
  )
    .bind(session.tenantId)
    .all<{
      id: string;
      total_cases: number;
      passed_cases: number;
      accuracy: number;
      report_json: string;
      created_at: string;
    }>();

  return c.json({
    data: runs.results.map((r) => ({
      id: r.id,
      total_cases: r.total_cases,
      passed_cases: r.passed_cases,
      accuracy: r.accuracy,
      report: JSON.parse(r.report_json),
      created_at: r.created_at,
    })),
  });
});

// Keep unused import guard satisfied
void DEFAULT_TENANT_ID;
