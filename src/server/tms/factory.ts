import { sha256Hex } from '../../shared/pii.ts';
import type { Env } from '../env.ts';
import { D1RateLimiter, RealTmsClient } from './real-client.ts';
import { MockTmsClient } from './mock-client.ts';
import type { IdempotencyStore, TmsClient } from './types.ts';

export class D1IdempotencyStore implements IdempotencyStore {
  constructor(private db: D1Database) {}

  async get(key: string) {
    return this.db
      .prepare(
        `SELECT key, status, response_json, request_payload_json, attempts
         FROM idempotency_keys WHERE key = ?1`
      )
      .bind(key)
      .first<{
        key: string;
        status: 'in_flight' | 'succeeded' | 'uncertain' | 'failed';
        response_json: string | null;
        request_payload_json: string;
        attempts: number;
      }>();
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
           status = excluded.status,
           response_json = COALESCE(excluded.response_json, idempotency_keys.response_json),
           error_message = excluded.error_message,
           attempts = excluded.attempts,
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
