import { sha256Hex } from '../../shared/pii.ts';
import type { Env } from '../env.ts';
import { D1RateLimiter, RealTmsClient } from './real-client.ts';
import { MockTmsClient } from './mock-client.ts';
import type { IdempotencyClaimResult, IdempotencyRecord, IdempotencyStore, TmsClient } from './types.ts';

const DEFAULT_STALE_LOCK_MS = 60_000;

export class D1IdempotencyStore implements IdempotencyStore {
  constructor(private db: D1Database) {}

  async get(key: string): Promise<IdempotencyRecord | null> {
    return this.db
      .prepare(
        `SELECT key, status, response_json, request_payload_json, attempts, updated_at
         FROM idempotency_keys WHERE key = ?1`
      )
      .bind(key)
      .first<IdempotencyRecord>();
  }

  /**
   * Atomically claims an idempotency key across concurrent Worker isolates.
   * Never overwrites an already-succeeded mutation.
   * Allows bounded recovery when an in_flight lock is older than staleLockMs
   * or when a prior attempt ended in failed/uncertain.
   */
  async claim(
    record: {
      key: string;
      tenant_id: string;
      awb: string;
      action: string;
      request_payload_json: string;
    },
    staleLockMs = DEFAULT_STALE_LOCK_MS
  ): Promise<IdempotencyClaimResult> {
    const now = new Date().toISOString();
    const staleCutoff = new Date(Date.now() - staleLockMs).toISOString();

    const insertRes = await this.db
      .prepare(
        `INSERT OR IGNORE INTO idempotency_keys
          (key, tenant_id, awb, action, request_payload_json, status, response_json, error_message, attempts, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'in_flight', NULL, NULL, 1, ?6, ?6)`
      )
      .bind(
        record.key,
        record.tenant_id,
        record.awb,
        record.action,
        record.request_payload_json,
        now
      )
      .run();

    if ((insertRes.meta?.changes ?? 0) > 0) {
      return { acquired: true, attempts: 1 };
    }

    const existing = await this.get(record.key);
    if (existing?.status === 'succeeded') {
      return { acquired: false, status: 'succeeded', response_json: existing.response_json };
    }

    const casRes = await this.db
      .prepare(
        `UPDATE idempotency_keys
         SET status = 'in_flight',
             attempts = attempts + 1,
             error_message = NULL,
             updated_at = ?1
         WHERE key = ?2
           AND status != 'succeeded'
           AND (status IN ('failed', 'uncertain') OR (status = 'in_flight' AND updated_at <= ?3))`
      )
      .bind(now, record.key, staleCutoff)
      .run();

    if ((casRes.meta?.changes ?? 0) > 0) {
      const updated = await this.get(record.key);
      return { acquired: true, attempts: updated?.attempts ?? 2 };
    }

    const after = await this.get(record.key);
    if (after?.status === 'succeeded') {
      return { acquired: false, status: 'succeeded', response_json: after.response_json };
    }
    return { acquired: false, status: 'in_flight' };
  }

  async upsert(record: {
    key: string;
    tenant_id: string;
    awb: string;
    action: string;
    request_payload_json: string;
    status: 'in_flight' | 'succeeded' | 'uncertain' | 'failed';
    response_json?: string | null;
    error_message?: string | null;
    attempts?: number;
  }): Promise<void> {
    const now = new Date().toISOString();
    await this.db
      .prepare(
        `INSERT INTO idempotency_keys
          (key, tenant_id, awb, action, request_payload_json, status, response_json, error_message, attempts, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)
         ON CONFLICT(key) DO UPDATE SET
           status = CASE WHEN idempotency_keys.status = 'succeeded' THEN 'succeeded' ELSE excluded.status END,
           response_json = CASE WHEN idempotency_keys.status = 'succeeded' THEN idempotency_keys.response_json ELSE COALESCE(excluded.response_json, idempotency_keys.response_json) END,
           error_message = CASE WHEN idempotency_keys.status = 'succeeded' THEN idempotency_keys.error_message ELSE excluded.error_message END,
           attempts = COALESCE(excluded.attempts, idempotency_keys.attempts),
           updated_at = excluded.updated_at`
      )
      .bind(
        record.key,
        record.tenant_id,
        record.awb,
        record.action,
        record.request_payload_json,
        record.status,
        record.response_json ?? null,
        record.error_message ?? null,
        record.attempts ?? 1,
        now
      )
      .run();
  }
}

const DEFAULT_TMS_BASE_URL = 'https://d2fx6o52qv8n2b.cloudfront.net';

// Shared singleton mock instance per Worker isolate so state persists across dev requests
let sharedMockClient: MockTmsClient | null = null;
export function getSharedMockClient(): MockTmsClient {
  if (!sharedMockClient) {
    sharedMockClient = new MockTmsClient();
  }
  return sharedMockClient;
}

export async function createTmsClientForKey(
  env: Env,
  tenantId: string,
  tmsApiKey: string
): Promise<TmsClient> {
  const keyFingerprint = (await sha256Hex(tmsApiKey)).slice(0, 24);
  return new RealTmsClient({
    baseUrl: env.TMS_BASE_URL || DEFAULT_TMS_BASE_URL,
    apiKey: tmsApiKey,
    keyFingerprint,
    tenantId,
    rateLimiter: new D1RateLimiter(env.DB),
    idempotencyStore: new D1IdempotencyStore(env.DB),
  });
}

export async function createDefaultTmsClient(env: Env, tenantId: string): Promise<TmsClient> {
  const mode = (env.TMS_MODE || 'mock').toLowerCase();
  if (mode === 'real' && env.TMS_API_KEY) {
    return createTmsClientForKey(env, tenantId, env.TMS_API_KEY);
  }
  return getSharedMockClient();
}
