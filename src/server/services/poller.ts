import { maskPhone, sha256Hex } from '../../shared/pii.ts';
import { createOpeningForShipment } from '../agent/engine.ts';
import { buildStaticMessage } from '../agent/templates.ts';
import { generateOpaqueId } from '../crypto.ts';
import type { Env } from '../env.ts';
import { createDefaultTmsClient } from '../tms/factory.ts';
import { doesShipmentMatchAction } from '../tms/reconcile.ts';
import { isD1QuotaError } from '../db-errors.ts';
import { TmsRateLimitError, type TmsClient, type TmsNdrEvent } from '../tms/types.ts';

export const DEFAULT_TENANT_ID = 'tenant_default';

// Per-isolate memoization eliminates redundant tenant upsert on every single API request
const ensuredTenants = new Set<string>();

/**
 * Synchronizes persisted shipment metadata in D1 ONLY after a TMS action is confirmed/reconciled.
 * Preserves historical courier_remark and audit timeline events.
 */
export async function syncConfirmedShipmentMetadata(
  db: D1Database,
  params: {
    tenantId: string;
    awb: string;
    action: 'reattempt' | 'address_update' | 'prepaid' | 'rto' | 'opt_out';
    addressCity?: string | null;
    addressPincode?: string | null;
    paymentMode?: string | null;
    now?: string;
  }
): Promise<void> {
  const now = params.now ?? new Date().toISOString();
  const nextStatus =
    params.action === 'rto'
      ? 'rto_initiated'
      : params.action === 'opt_out'
        ? 'opted_out'
        : `${params.action}_confirmed`;

  const nextPaymentMode =
    params.action === 'prepaid' ? 'PREPAID' : (params.paymentMode ?? null);

  await db
    .prepare(
      `UPDATE shipments SET
         status = ?1,
         rescue_action = ?2,
         address_city = CASE WHEN ?3 IS NOT NULL AND ?3 != '' THEN ?3 ELSE address_city END,
         address_pincode = CASE WHEN ?4 IS NOT NULL AND ?4 != '' THEN ?4 ELSE address_pincode END,
         payment_mode = CASE WHEN ?5 IS NOT NULL AND ?5 != '' THEN ?5 ELSE payment_mode END,
         updated_at = ?6
       WHERE tenant_id = ?7 AND awb = ?8`
    )
    .bind(
      nextStatus,
      params.action,
      params.action === 'address_update' ? (params.addressCity ?? null) : null,
      params.action === 'address_update' ? (params.addressPincode ?? null) : null,
      nextPaymentMode,
      now,
      params.tenantId,
      params.awb
    )
    .run();
}

export async function ensureDefaultTenant(db: D1Database): Promise<void> {
  if (ensuredTenants.has(DEFAULT_TENANT_ID)) return;
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT OR IGNORE INTO tenants (id, name, tms_key_fingerprint, created_at)
       VALUES (?1, ?2, ?3, ?4)`
    )
    .bind(DEFAULT_TENANT_ID, 'Dellivery Pilot Tenant', 'mock-local-tenant', now)
    .run();
  ensuredTenants.add(DEFAULT_TENANT_ID);
}

export async function upsertShipmentAndConversation(
  db: D1Database,
  tenantId: string,
  ev: TmsNdrEvent
): Promise<{ createdConversation: boolean; conversationId?: string }> {
  const now = new Date().toISOString();
  const phoneHash = ev.customer?.phone ? await sha256Hex(ev.customer.phone) : null;
  const phoneMasked = maskPhone(ev.customer?.phone);
  const shipmentId = `shp_${tenantId}_${ev.awb}`;

  await db
    .prepare(
      `INSERT INTO shipments (
        id, tenant_id, awb, ndr_id, brand, reason_code, courier_remark,
        attempt_no, attempted_at, payment_mode, cod_amount,
        customer_name, customer_phone_masked, customer_phone_hash,
        preferred_language, address_city, address_pincode,
        status, updated_at, created_at
      ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15,?16,?17,'open',?18,?18)
      ON CONFLICT(tenant_id, awb) DO UPDATE SET
        ndr_id = excluded.ndr_id,
        reason_code = excluded.reason_code,
        courier_remark = excluded.courier_remark,
        attempt_no = excluded.attempt_no,
        attempted_at = excluded.attempted_at,
        updated_at = excluded.updated_at`
    )
    .bind(
      shipmentId,
      tenantId,
      ev.awb,
      ev.ndr_id,
      ev.brand,
      ev.reason_code,
      ev.courier_remark ?? null,
      ev.attempt_no,
      ev.attempted_at,
      ev.payment_mode,
      ev.cod_amount,
      ev.customer?.name ?? null,
      phoneMasked,
      phoneHash,
      ev.customer?.preferred_language ?? null,
      ev.address?.city ?? null,
      ev.address?.pincode ?? null,
      now
    )
    .run();

  // Ensure brand config row exists
  await db
    .prepare(
      `INSERT OR IGNORE INTO brands (id, tenant_id, name, tone, allowed_languages, allowed_actions, avg_rto_cost_inr, updated_at)
       VALUES (?1, ?2, ?3, 'warm_professional', '["en","hi","hinglish","ta"]', '["reattempt","address_update","prepaid","rto","opt_out"]', 175, ?4)`
    )
    .bind(`brd_${tenantId}_${ev.brand.toLowerCase().replace(/\s+/g, '_')}`, tenantId, ev.brand, now)
    .run();

  // Check if a non-eval conversation already exists
  const existingConv = await db
    .prepare(
      `SELECT id FROM conversations WHERE tenant_id = ?1 AND awb = ?2 AND is_eval = 0 LIMIT 1`
    )
    .bind(tenantId, ev.awb)
    .first<{ id: string }>();

  if (existingConv) {
    return { createdConversation: false, conversationId: existingConv.id };
  }

  // Check opt-out suppression before creating outbound opening
  const optedOut = await db
    .prepare(`SELECT id FROM opt_outs WHERE tenant_id = ?1 AND awb = ?2 LIMIT 1`)
    .bind(tenantId, ev.awb)
    .first();

  if (optedOut) {
    return { createdConversation: false };
  }

  const opening = createOpeningForShipment({
    awb: ev.awb,
    brand: ev.brand,
    status: 'open',
    reason_code: ev.reason_code,
    cod_amount: ev.cod_amount,
    customer: ev.customer,
  });

  const convId = generateOpaqueId('conv');
  await db
    .prepare(
      `INSERT INTO conversations (
        id, tenant_id, awb, shipment_id, channel, is_eval, language,
        state, last_agent_message_at, created_at, updated_at
      ) VALUES (?1,?2,?3,?4,'webchat',0,?5,'opening_sent',?6,?6,?6)`
    )
    .bind(convId, tenantId, ev.awb, shipmentId, opening.language, now)
    .run();

  await db
    .prepare(
      `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, intent, created_at)
       VALUES (?1, ?2, ?3, 'agent', ?4, ?4, 'opening', ?5)`
    )
    .bind(generateOpaqueId('msg'), convId, tenantId, opening.message, now)
    .run();

  await db
    .prepare(
      `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
       VALUES (?1, ?2, ?3, ?4, 'ndr.contacted', 'agent', ?5, ?6)`
    )
    .bind(
      generateOpaqueId('tl'),
      tenantId,
      ev.awb,
      convId,
      `Opening outreach sent (${ev.reason_code}, ${opening.language})`,
      now
    )
    .run();

  return { createdConversation: true, conversationId: convId };
}

/**
 * Polls bounded multi-page batches of open NDRs per cron trigger (default: up to 4 pages × 50 = 200 NDRs)
 * to balance backlog drain speed against Cloudflare Workers free-tier CPU limits and TMS 30 req/min.
 * At a 5-minute cron schedule, this processes up to 2,400 NDRs/hour (~50 min to drain a 2,000-event backlog).
 */
export async function pollNdrBatch(
  env: Env,
  tenantId = DEFAULT_TENANT_ID,
  tmsOverride?: TmsClient,
  opts: { maxPages?: number } = {}
): Promise<{ polled: number; pagesFetched: number; createdConversations: number; nextPage: number; rateLimited: boolean }> {
  await ensureDefaultTenant(env.DB);
  const tms = tmsOverride ?? (await createDefaultTmsClient(env, tenantId));
  const maxPages = Math.min(Math.max(opts.maxPages ?? 4, 1), 10);

  const syncRow = await env.DB.prepare(
    `SELECT next_page FROM sync_state WHERE tenant_id = ?1`
  )
    .bind(tenantId)
    .first<{ next_page: number }>();

  let pageToFetch = syncRow?.next_page ?? 1;
  const now = new Date().toISOString();
  let totalPolled = 0;
  let pagesFetched = 0;
  let createdConversations = 0;
  let rateLimited = false;

  try {
    for (let i = 0; i < maxPages; i++) {
      let page;
      try {
        page = await tms.listNdrs({ status: 'open', page: pageToFetch, perPage: 50 });
      } catch (err) {
        if (err instanceof TmsRateLimitError) {
          rateLimited = true;
          break;
        }
        throw err;
      }

      pagesFetched++;
      totalPolled += page.data.length;

      // Batch-check existing AWBs so unchanged already-known NDRs are skipped (massive D1 read/write savings!)
      const knownMap = new Map<string, { attempt_no: number; reason_code: string }>();
      if (page.data.length > 0) {
        const awbs = page.data.map((ev) => ev.awb);
        const placeholders = awbs.map((_, idx) => `?${idx + 2}`).join(',');
        const existingRows = await env.DB.prepare(
          `SELECT awb, attempt_no, reason_code FROM shipments
           WHERE tenant_id = ?1 AND awb IN (${placeholders})`
        )
          .bind(tenantId, ...awbs)
          .all<{ awb: string; attempt_no: number; reason_code: string }>();
        for (const r of existingRows.results ?? []) {
          knownMap.set(r.awb, { attempt_no: r.attempt_no, reason_code: r.reason_code });
        }
      }

      for (const ev of page.data) {
        const prev = knownMap.get(ev.awb);
        if (prev && prev.attempt_no === ev.attempt_no && prev.reason_code === ev.reason_code) {
          continue;
        }
        const res = await upsertShipmentAndConversation(env.DB, tenantId, ev);
        if (res.createdConversation) createdConversations++;
      }

      if (page.next_page === null) {
        pageToFetch = 1;
        break;
      }
      pageToFetch = page.next_page;
    }

    await env.DB.prepare(
      `INSERT INTO sync_state (tenant_id, next_page, last_polled_at, last_ndr_count, last_error)
       VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT(tenant_id) DO UPDATE SET
         next_page = excluded.next_page,
         last_polled_at = excluded.last_polled_at,
         last_ndr_count = excluded.last_ndr_count,
         last_error = excluded.last_error`
    )
      .bind(
        tenantId,
        pageToFetch,
        now,
        totalPolled,
        rateLimited ? 'Paused batch on TMS 30 req/min rate limit' : null
      )
      .run();

    return {
      polled: totalPolled,
      pagesFetched,
      createdConversations,
      nextPage: pageToFetch,
      rateLimited,
    };
  } catch (err) {
    // Do not attempt another D1 write when daily quota is exhausted
    if (isD1QuotaError(err)) {
      throw err;
    }
    const msg = err instanceof Error ? err.message : 'Poll failed';
    await env.DB.prepare(
      `INSERT INTO sync_state (tenant_id, next_page, last_polled_at, last_ndr_count, last_error)
       VALUES (?1, ?2, ?3, 0, ?4)
       ON CONFLICT(tenant_id) DO UPDATE SET
         last_polled_at = excluded.last_polled_at,
         last_error = excluded.last_error`
    )
      .bind(tenantId, pageToFetch, now, msg)
      .run();
    throw err;
  }
}

/**
 * Exactly ONE reminder for non-responsive customers, then escalate to ops desk.
 * Never sends reminders to opted-out or human-takeover conversations.
 */
export async function runReminderAndEscalationSweep(
  env: Env,
  tenantId = DEFAULT_TENANT_ID,
  opts: { reminderAfterMinutes?: number; escalateAfterMinutes?: number; batchSize?: number } = {}
): Promise<{ remindersSent: number; escalated: number }> {
  const reminderAfterMs = (opts.reminderAfterMinutes ?? 60) * 60_000;
  const escalateAfterMs = (opts.escalateAfterMinutes ?? 120) * 60_000;
  const batchSize = Math.min(opts.batchSize ?? 25, 50);

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const reminderCutoff = new Date(nowDate.getTime() - reminderAfterMs).toISOString();
  const escalateCutoff = new Date(nowDate.getTime() - escalateAfterMs).toISOString();

  // 1. Send single reminder where no customer reply, no reminder yet, not opted out, not taken over
  const toRemind = await env.DB.prepare(
    `SELECT id, awb, language FROM conversations
     WHERE tenant_id = ?1
       AND is_eval = 0
       AND state = 'opening_sent'
       AND opted_out = 0
       AND human_takeover = 0
       AND last_customer_message_at IS NULL
       AND reminder_sent_at IS NULL
       AND created_at <= ?2
     LIMIT ?3`
  )
    .bind(tenantId, reminderCutoff, batchSize)
    .all<{ id: string; awb: string; language: 'en' | 'hi' | 'hinglish' | 'ta' }>();

  let remindersSent = 0;
  for (const conv of toRemind.results) {
    const text = buildStaticMessage('reminder', conv.language);
    await env.DB.prepare(
      `UPDATE conversations SET reminder_sent_at = ?1, last_agent_message_at = ?1, updated_at = ?1 WHERE id = ?2`
    )
      .bind(nowIso, conv.id)
      .run();
    await env.DB.prepare(
      `INSERT INTO messages (id, conversation_id, tenant_id, sender, body, body_redacted, intent, created_at)
       VALUES (?1, ?2, ?3, 'agent', ?4, ?4, 'reminder', ?5)`
    )
      .bind(generateOpaqueId('msg'), conv.id, tenantId, text, nowIso)
      .run();
    await env.DB.prepare(
      `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
       VALUES (?1, ?2, ?3, ?4, 'reminder.sent', 'cron', 'Sent single non-response reminder', ?5)`
    )
      .bind(generateOpaqueId('tl'), tenantId, conv.awb, conv.id, nowIso)
      .run();
    remindersSent++;
  }

  // 2. Escalate conversations that already received their ONE reminder and still have no reply
  const toEscalate = await env.DB.prepare(
    `SELECT id, awb FROM conversations
     WHERE tenant_id = ?1
       AND is_eval = 0
       AND state = 'opening_sent'
       AND opted_out = 0
       AND human_takeover = 0
       AND last_customer_message_at IS NULL
       AND reminder_sent_at IS NOT NULL
       AND reminder_sent_at <= ?2
     LIMIT ?3`
  )
    .bind(tenantId, escalateCutoff, batchSize)
    .all<{ id: string; awb: string }>();

  let escalated = 0;
  for (const conv of toEscalate.results) {
    await env.DB.prepare(
      `UPDATE conversations SET state = 'escalated', escalated_at = ?1, updated_at = ?1 WHERE id = ?2`
    )
      .bind(nowIso, conv.id)
      .run();
    await env.DB.prepare(
      `INSERT INTO timeline_events (id, tenant_id, awb, conversation_id, event_type, actor, summary, created_at)
       VALUES (?1, ?2, ?3, ?4, 'conversation.escalated', 'cron', 'Escalated to ops after 1 unanswered reminder', ?5)`
    )
      .bind(generateOpaqueId('tl'), tenantId, conv.awb, conv.id, nowIso)
      .run();
    escalated++;
  }

  return { remindersSent, escalated };
}

/**
 * Reconciles pending/uncertain TMS writes recorded in idempotency_keys.
 */
export async function reconcileUncertainWrites(
  env: Env,
  tenantId = DEFAULT_TENANT_ID,
  tmsOverride?: TmsClient
): Promise<{ checked: number; reconciled: number }> {
  const uncertain = await env.DB.prepare(
    `SELECT key, awb, action, request_payload_json FROM idempotency_keys
     WHERE tenant_id = ?1 AND status = 'uncertain'
     LIMIT 10`
  )
    .bind(tenantId)
    .all<{ key: string; awb: string; action: string; request_payload_json: string }>();

  if (uncertain.results.length === 0) {
    return { checked: 0, reconciled: 0 };
  }

  const tms = tmsOverride ?? (await createDefaultTmsClient(env, tenantId));
  let reconciled = 0;
  const now = new Date().toISOString();

  for (const row of uncertain.results) {
    try {
      const shipment = await tms.getShipment(row.awb);
      if (!shipment) continue;
      const payload = JSON.parse(row.request_payload_json) as Record<string, unknown>;
      const matched = doesShipmentMatchAction(shipment, row.action, payload);
      if (matched) {
        await env.DB.prepare(
          `UPDATE idempotency_keys SET status = 'succeeded', response_json = ?1, updated_at = ?2 WHERE key = ?3`
        )
          .bind(JSON.stringify({ reconciled: true }), now, row.key)
          .run();

        if (
          row.action === 'reattempt' ||
          row.action === 'address_update' ||
          row.action === 'prepaid' ||
          row.action === 'rto' ||
          row.action === 'opt_out'
        ) {
          await syncConfirmedShipmentMetadata(env.DB, {
            tenantId,
            awb: row.awb,
            action: row.action,
            addressCity:
              row.action === 'address_update'
                ? (shipment.address?.city ?? (payload.city as string | undefined) ?? null)
                : null,
            addressPincode:
              row.action === 'address_update'
                ? (shipment.address?.pincode ?? (payload.pincode as string | undefined) ?? null)
                : null,
            paymentMode: row.action === 'prepaid' ? 'PREPAID' : null,
            now,
          });
        }

        await env.DB.prepare(
          `INSERT INTO timeline_events (id, tenant_id, awb, event_type, actor, summary, created_at)
           VALUES (?1, ?2, ?3, 'write.reconciled', 'cron', ?4, ?5)`
        )
          .bind(
            generateOpaqueId('tl'),
            tenantId,
            row.awb,
            `Reconciled uncertain ${row.action} write via shipment read-back`,
            now
          )
          .run();
        reconciled++;
      }
    } catch {
      // Leave uncertain for next cron run
    }
  }

  return { checked: uncertain.results.length, reconciled };
}
