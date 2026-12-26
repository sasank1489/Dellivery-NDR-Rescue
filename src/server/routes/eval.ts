import { Hono } from 'hono';
import { maskPhone, redactPiiForLogs, sha256Hex } from '../../shared/pii.ts';
import type {
  ConversationState,
  Language,
  PendingAction,
  ReasonCode,
} from '../../shared/types.ts';
import { EvalCreateSchema, EvalMessageSchema } from '../../shared/types.ts';
import { createOpeningForShipment, processCustomerTurn } from '../agent/engine.ts';
import { decryptSecret, encryptSecret, generateOpaqueId } from '../crypto.ts';
import type { Env } from '../env.ts';
import { getBoolEnv } from '../env.ts';
import { createTmsClientForKey } from '../tms/factory.ts';
import { TmsHttpError, TmsRateLimitError } from '../tms/types.ts';
import { syncConfirmedShipmentMetadata } from '../services/poller.ts';
import { invalidateMetricsCache } from '../services/analytics.ts';

const DEFAULT_ENC_SECRET = 'dev-only-encryption-secret-32chars!!';

function getEncryptionSecret(env: Env): string {
  return env.ENCRYPTION_SECRET || DEFAULT_ENC_SECRET;
}

export const evalRoutes = new Hono<{ Bindings: Env }>();

// Guard: enabled only via environment flag
evalRoutes.use('*', async (c, next) => {
  if (!getBoolEnv(c.env.EVAL_ENDPOINTS_ENABLED, false)) {
    return c.json({ error: 'Evaluator endpoints are disabled' }, 404);
  }
  await next();
});

/**
 * Mandatory Endpoint 1:
 * POST /api/eval/conversations
 * Reads the requested shipment from the real TMS sandbox using the supplied key.
 */
evalRoutes.post('/conversations', async (c) => {
  const body = await c.req.json().catch(() => null);
  const parsed = EvalCreateSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload. Expected { awb, tms_api_key }.' }, 400);
  }

  const { awb, tms_api_key } = parsed.data;
  const keyFingerprint = (await sha256Hex(tms_api_key)).slice(0, 24);
  const tenantId = `eval_${keyFingerprint.slice(0, 12)}`;
  const now = new Date().toISOString();

  // Encrypt supplied TMS key before persisting (never logged or returned)
  const encKey = await encryptSecret(tms_api_key, getEncryptionSecret(c.env));

  // Ensure isolated tenant row
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO tenants (id, name, tms_api_key_enc, tms_key_fingerprint, created_at)
     VALUES (?1, ?2, ?3, ?4, ?5)`
  )
    .bind(tenantId, `Eval Tenant ${keyFingerprint.slice(0, 6)}`, encKey, keyFingerprint, now)
    .run();

  try {
    const tms = await createTmsClientForKey(c.env, tenantId, tms_api_key);
    let shipment = await tms.getShipment(awb);

    // Fallback: check NDR list by ?awb= if shipment endpoint lacked reason_code
    if (!shipment) {
      return c.json({ error: `Shipment ${awb} not found in TMS sandbox` }, 404);
    }
    if (!shipment.reason_code) {
      const ndrPage = await tms.listNdrs({ awb, page: 1, perPage: 1 }).catch(() => null);
      const ev = ndrPage?.data?.[0];
      if (ev) {
        shipment = {
          ...shipment,
          ndr_id: ev.ndr_id,
          reason_code: ev.reason_code,
          courier_remark: ev.courier_remark,
          cod_amount: ev.cod_amount,
          customer: shipment.customer ?? ev.customer,
          address: shipment.address ?? ev.address,
        };
      }
    }

    const opening = createOpeningForShipment(shipment);
    const convId = generateOpaqueId('evc');
    const shipmentId = `shp_${tenantId}_${awb}`;

    // Upsert shipment metadata (PII masked!)
    await c.env.DB.prepare(
      `INSERT INTO shipments (
        id, tenant_id, awb, ndr_id, brand, reason_code, courier_remark,
        attempt_no, attempted_at, payment_mode, cod_amount,
        customer_name, customer_phone_masked, customer_phone_hash,
        preferred_language, address_city, address_pincode,
        status, updated_at, created_at
      ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,'open',?18,?18)
      ON CONFLICT(tenant_id, awb) DO UPDATE SET
        reason_code = excluded.reason_code,
        updated_at = excluded.updated_at`
    )
      .bind(
        shipmentId,
        tenantId,
        awb,
        shipment.ndr_id ?? null,
        shipment.brand ?? 'Dellivery Brand',
        shipment.reason_code ?? 'CUSTOMER_NOT_REACHABLE',
        shipment.courier_remark ?? null,
        shipment.attempt_no ?? 1,
        shipment.attempted_at ?? now,
        shipment.payment_mode ?? 'COD',
        shipment.cod_amount ?? 0,
        shipment.customer?.name ?? null,
        maskPhone(shipment.customer?.phone),
        shipment.customer?.phone ? await sha256Hex(shipment.customer.phone) : null,
        shipment.customer?.preferred_language ?? null,
        shipment.address?.city ?? null,
        shipment.address?.pincode ?? null,
        now
      )
      .run();

    await c.env.DB.prepare(
      `INSERT INTO conversations (
        id, tenant_id, awb, shipment_id, channel, is_eval, eval_tms_key_enc,
        language, state, last_agent_message_at, created_at, updated_at
      ) VALUES (?1,?2,?3,?4,'eval',1,?5,?6,'opening_sent',?7,?7,?7)`
    )
      .bind(convId, tenantId, awb, shipmentId, encKey, opening.language, now)
      .run();

    await c.env.DB.prepare(
      `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, intent, created_at)
       VALUES (?1, ?2, ?3, 'agent', ?4, ?4, 'opening', ?5)`
    )
      .bind(generateOpaqueId('msg'), convId, tenantId, opening.message, now)
      .run();

    return c.json(
      {
        conversation_id: convId,
        messages: [{ text: opening.message }],
      },
      200
    );
  } catch (err) {
    if (err instanceof TmsRateLimitError) {
      return c.json({ error: err.message }, 429);
    }
    if (err instanceof TmsHttpError) {
      return c.json({ error: err.message }, err.status as 400 | 401 | 403 | 404 | 502);
    }
    return c.json(
      { error: err instanceof Error ? err.message : 'Failed to initialize eval conversation' },
      502
    );
  }
});

/**
 * Mandatory Endpoint 2:
 * POST /api/eval/conversations/:id/messages
 * Completes processing including required TMS write-back before returning.
 */
evalRoutes.post('/conversations/:id/messages', async (c) => {
  const convId = c.req.param('id');
  const body = await c.req.json().catch(() => null);
  const parsed = EvalMessageSchema.safeParse(body);
  if (!parsed.success) {
    return c.json({ error: 'Invalid payload. Expected { text }.' }, 400);
  }

  const conv = await c.env.DB.prepare(
    `SELECT c.*, s.brand, s.reason_code, s.customer_name, s.cod_amount, s.address_city
     FROM conversations c
     LEFT JOIN shipments s ON s.id = c.shipment_id
     WHERE c.id = ?1 AND c.is_eval = 1`
  )
    .bind(convId)
    .first<{
      id: string;
      tenant_id: string;
      awb: string;
      shipment_id: string;
      eval_tms_key_enc: string | null;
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
    }>();

  if (!conv || !conv.eval_tms_key_enc) {
    return c.json({ error: 'Conversation not found' }, 404);
  }

  const tmsApiKey = await decryptSecret(conv.eval_tms_key_enc, getEncryptionSecret(c.env));
  const tms = await createTmsClientForKey(c.env, conv.tenant_id, tmsApiKey);
  const now = new Date().toISOString();

  // Persist customer message (redacted copy for logs/audit)
  const customerText = parsed.data.text;
  await c.env.DB.prepare(
    `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, created_at)
     VALUES (?1, ?2, ?3, 'customer', ?4, ?5, ?6)`
  )
    .bind(
      generateOpaqueId('msg'),
      conv.id,
      conv.tenant_id,
      customerText,
      redactPiiForLogs(customerText),
      now
    )
    .run();

  // Decode pending state (supports awaitingPinFix meta wrapper)
  let pendingAction: PendingAction | null = null;
  let awaitingPinFix: { line1: string; landmark: string; city: string } | null = null;
  if (conv.pending_action_json) {
    try {
      const raw = JSON.parse(conv.pending_action_json) as Record<string, unknown>;
      if (raw._pinFix && typeof raw._pinFix === 'object') {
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
      humanTakeover: Boolean(conv.human_takeover),
    },
    text: customerText,
    tms,
    env: c.env,
    useWorkersAi: true,
  });

  const storedPending = output.awaitingPinFix
    ? JSON.stringify({ _pinFix: output.awaitingPinFix, _pending: output.pendingAction ?? undefined })
    : output.pendingAction
      ? JSON.stringify(output.pendingAction)
      : null;

  const isResolved =
    output.nextState === 'resolved_rescued' ||
    output.nextState === 'resolved_rto' ||
    output.nextState === 'opted_out' ||
    output.nextState === 'closed_politely';

  await c.env.DB.prepare(
    `UPDATE conversations SET
       language = ?1,
       state = ?2,
       pending_action_json = ?3,
       opted_out = ?4,
       last_customer_message_at = ?5,
       last_agent_message_at = CASE WHEN ?6 != '' THEN ?5 ELSE last_agent_message_at END,
       resolved_at = CASE WHEN ?7 = 1 AND resolved_at IS NULL THEN ?5 ELSE resolved_at END,
       resolution_outcome = COALESCE(?8, resolution_outcome),
       updated_at = ?5
     WHERE id = ?9`
  )
    .bind(
      output.language,
      output.nextState,
      storedPending,
      output.nextState === 'opted_out' ? 1 : conv.opted_out,
      now,
      output.reply,
      isResolved ? 1 : 0,
      output.actionSucceeded && output.actionExecuted ? output.actionExecuted : null,
      conv.id
    )
    .run();

  if (output.actionExecuted === 'opt_out') {
    await c.env.DB.prepare(
      `INSERT OR IGNORE INTO opt_outs (id, tenant_id, awb, source, created_at)
       VALUES (?1, ?2, ?3, 'customer_stop', ?4)`
    )
      .bind(generateOpaqueId('opt'), conv.tenant_id, conv.awb, now)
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
      tenantId: conv.tenant_id,
      awb: conv.awb,
      action: act.action,
      addressCity: act.action === 'address_update' ? (payload?.city ?? null) : null,
      addressPincode: act.action === 'address_update' ? (payload?.pincode ?? null) : null,
      paymentMode: act.action === 'prepaid' ? 'PREPAID' : null,
      now,
    });
  }
  if (actionsToSync.length > 0) {
    invalidateMetricsCache(conv.tenant_id);
  }

  if (output.reply) {
    await c.env.DB.prepare(
      `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, intent, created_at)
       VALUES (?1, ?2, ?3, 'agent', ?4, ?4, ?5, ?6)`
    )
      .bind(generateOpaqueId('msg'), conv.id, conv.tenant_id, output.reply, output.intent, now)
      .run();
  }

  return c.json({
    messages: output.reply ? [{ text: output.reply }] : [],
  });
});
