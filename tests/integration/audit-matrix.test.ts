import { describe, expect, it, vi } from 'vitest';
import { app } from '../../src/server/index.ts';
import type { Env } from '../../src/server/env.ts';
import {
  buildSessionCookieHeader,
  createSessionToken,
  isHttpsRequest,
  verifySessionToken,
} from '../../src/server/services/auth.ts';
import { syncConfirmedShipmentMetadata } from '../../src/server/services/poller.ts';
import { classifyWithWorkersAi } from '../../src/server/agent/ai-client.ts';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';
import { RealTmsClient } from '../../src/server/tms/real-client.ts';
import {
  TmsHttpError,
  TmsRateLimitError,
  type IdempotencyClaimResult,
  type IdempotencyRecord,
  type IdempotencyStore,
} from '../../src/server/tms/types.ts';
import { extractAddress } from '../../src/server/agent/extractor.ts';

function makeEnvWithD1(overrides: {
  aiLogsCount?: number;
  capturedSql?: Array<{ sql: string; binds: unknown[] }>;
  conversationsByTenant?: Map<string, Record<string, unknown>>;
  shipments?: Array<Record<string, unknown>>;
  aiRun?: (model: string, input: Record<string, unknown>) => Promise<unknown>;
  sessionSecret?: string;
  demoEmail?: string;
  demoPassword?: string;
} = {}): Env {
  const captured = overrides.capturedSql ?? [];
  const convMap = overrides.conversationsByTenant ?? new Map();
  const shipments = overrides.shipments ?? [];

  const makeStmt = (sql: string, binds: unknown[] = []) => ({
    bind: (...args: unknown[]) => makeStmt(sql, args),
    first: async <T,>() => {
      captured.push({ sql, binds });
      if (sql.includes('COUNT(*) AS cnt FROM ai_usage_logs')) {
        return { cnt: overrides.aiLogsCount ?? 0 } as unknown as T;
      }
      if (sql.includes('COUNT(*) AS total') && sql.includes('FROM shipments')) {
        return { total: shipments.length } as unknown as T;
      }
      if (sql.includes('FROM conversations c') && sql.includes('c.tenant_id = ?2')) {
        const key = `${String(binds[1])}:${String(binds[0])}`;
        return (convMap.get(key) ?? null) as unknown as T;
      }
      return null;
    },
    all: async () => {
      captured.push({ sql, binds });
      if (sql.includes('FROM shipments s') && sql.includes('LIMIT')) {
        const limit = Number(binds[binds.length - 2] ?? 25);
        const offset = Number(binds[binds.length - 1] ?? 0);
        return { results: shipments.slice(offset, offset + limit) };
      }
      return { results: [] };
    },
    run: async () => {
      captured.push({ sql, binds });
      return { success: true, meta: { changes: 1 } };
    },
  });

  return {
    DB: { prepare: (sql: string) => makeStmt(sql) } as unknown as D1Database,
    SESSION_SECRET: overrides.sessionSecret ?? 'audit-test-secret-32-chars-minimum!',
    DEMO_OPS_EMAIL: overrides.demoEmail ?? 'ops@test.local',
    DEMO_OPS_PASSWORD: overrides.demoPassword ?? 'strong-test-password',
    AI_ENABLED: 'true',
    AI_DAILY_REQUEST_LIMIT: '500',
    AI: overrides.aiRun ? { run: overrides.aiRun } : undefined,
  } as unknown as Env;
}

function makeAtomicMemoryIdempStore(): IdempotencyStore & {
  records: Map<string, IdempotencyRecord>;
} {
  const records = new Map<string, IdempotencyRecord>();
  return {
    records,
    async get(key) {
      return records.get(key) ?? null;
    },
    async claim(rec, staleLockMs = 60_000): Promise<IdempotencyClaimResult> {
      const existing = records.get(rec.key);
      const nowMs = Date.now();
      if (!existing) {
        records.set(rec.key, {
          key: rec.key,
          status: 'in_flight',
          response_json: null,
          request_payload_json: rec.request_payload_json,
          attempts: 1,
          updated_at: new Date(nowMs).toISOString(),
        });
        return { acquired: true, attempts: 1 };
      }
      if (existing.status === 'succeeded') {
        return { acquired: false, status: 'succeeded', response_json: existing.response_json };
      }
      const updatedMs = existing.updated_at ? Date.parse(existing.updated_at) : 0;
      const isStale = existing.status === 'in_flight' && nowMs - updatedMs >= staleLockMs;
      if (existing.status === 'failed' || existing.status === 'uncertain' || isStale) {
        const nextAttempts = existing.attempts + 1;
        records.set(rec.key, {
          ...existing,
          status: 'in_flight',
          attempts: nextAttempts,
          updated_at: new Date(nowMs).toISOString(),
        });
        return { acquired: true, attempts: nextAttempts };
      }
      return { acquired: false, status: 'in_flight' };
    },
    async upsert(rec) {
      const prev = records.get(rec.key);
      if (prev?.status === 'succeeded') return; // Never overwrite succeeded mutation
      records.set(rec.key, {
        key: rec.key,
        status: rec.status,
        response_json: rec.response_json ?? prev?.response_json ?? null,
        request_payload_json: rec.request_payload_json,
        attempts: rec.attempts ?? prev?.attempts ?? 1,
        updated_at: new Date().toISOString(),
      });
    },
  };
}

describe('Final Hardening & Audit Regression Matrix', () => {
  // 1. Auth hardening
  it('fails closed (503) when auth secrets are missing, sets Secure cookie on HTTPS, and clears on logout', async () => {
    const unconfiguredEnv = {
      DB: { prepare: () => ({ bind: () => ({ run: async () => ({}), first: async () => null }) }) } as unknown as D1Database,
    } as Env;
    const unconfRes = await app.request(
      '/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ops@test.local', password: 'pw' }),
      },
      unconfiguredEnv
    );
    expect(unconfRes.status).toBe(503);

    expect(isHttpsRequest('https://example.workers.dev/api/auth/login')).toBe(true);
    expect(isHttpsRequest('http://127.0.0.1:8787/api/auth/login')).toBe(false);
    expect(buildSessionCookieHeader('tok', { isSecure: true, maxAgeSeconds: 86400 })).toContain('; Secure');
    expect(buildSessionCookieHeader('tok', { isSecure: false, maxAgeSeconds: 86400 })).not.toContain('Secure');

    const env = makeEnvWithD1();
    const logoutRes = await app.request('/api/auth/logout', { method: 'POST' }, env);
    expect(logoutRes.headers.get('Set-Cookie')).toContain('Max-Age=0');
  });

  // 2. Atomic idempotency & concurrency
  it('allows only one concurrent in-flight claim across isolates and never overwrites succeeded state', async () => {
    const store = makeAtomicMemoryIdempStore();
    let resolveFetch!: (res: Response) => void;
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const clientA = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'test-key',
      keyFingerprint: 'fp-race',
      tenantId: 't1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      idempotencyStore: store,
    });
    const clientB = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'test-key',
      keyFingerprint: 'fp-race',
      tenantId: 't1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      idempotencyStore: store,
    });

    const pA = clientA.scheduleReattempt('AWB1', { date: '2026-12-26', slot: 'evening' }, 'idem-concurrent');
    const pB = clientB.scheduleReattempt('AWB1', { date: '2026-12-26', slot: 'evening' }, 'idem-concurrent');

    // Wait a tick for claims to settle
    await new Promise((r) => setTimeout(r, 15));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    resolveFetch(
      new Response(JSON.stringify({ ok: true, status: 'reattempt_scheduled' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const [resA, resB] = await Promise.all([pA, pB]);
    expect(resA.ok).toBe(true);
    expect(resB.ok).toBe(false);
    expect(resB.status).toBe(409);

    // Subsequent retry returns deduplicated success without calling fetch again
    const resC = await clientB.scheduleReattempt('AWB1', { date: '2026-12-26', slot: 'evening' }, 'idem-concurrent');
    expect(resC.ok).toBe(true);
    expect(resC.deduplicated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Attempting to overwrite succeeded with in_flight must be ignored
    await store.upsert({
      key: 'idem-concurrent',
      tenant_id: 't1',
      awb: 'AWB1',
      action: 'reattempt',
      request_payload_json: '{}',
      status: 'in_flight',
    });
    expect(store.records.get('idem-concurrent')?.status).toBe('succeeded');
  });

  it('recovers a stale in_flight lock cleanly', async () => {
    const store = makeAtomicMemoryIdempStore();
    store.records.set('idem-stale', {
      key: 'idem-stale',
      status: 'in_flight',
      response_json: null,
      request_payload_json: '{}',
      attempts: 1,
      updated_at: new Date(Date.now() - 120_000).toISOString(), // 2 minutes old
    });

    const claim = await store.claim!(
      { key: 'idem-stale', tenant_id: 't1', awb: 'AWB1', action: 'reattempt', request_payload_json: '{}' },
      60_000
    );
    expect(claim.acquired).toBe(true);
    if (claim.acquired) expect(claim.attempts).toBe(2);
  });

  // 3. Behavioral cross-tenant isolation
  it('behaviorally blocks tenant_A from reading tenant_B conversation while allowing own tenant', async () => {
    const convs = new Map<string, Record<string, unknown>>();
    convs.set('tenant_B:conv_secret_b', { id: 'conv_secret_b', tenant_id: 'tenant_B', awb: 'AWB_B' });
    convs.set('tenant_A:conv_own_a', { id: 'conv_own_a', tenant_id: 'tenant_A', awb: 'AWB_A' });

    const env = makeEnvWithD1({ conversationsByTenant: convs });
    const tokenA = await createSessionToken(
      { email: 'ops@a.local', tenantId: 'tenant_A', role: 'ops_lead', exp: Date.now() + 60_000 },
      env
    );

    const forbidden = await app.request(
      '/api/ops/conversations/conv_secret_b',
      { headers: { Authorization: `Bearer ${tokenA}` } },
      env
    );
    expect(forbidden.status).toBe(404);

    const allowed = await app.request(
      '/api/ops/conversations/conv_own_a',
      { headers: { Authorization: `Bearer ${tokenA}` } },
      env
    );
    expect(allowed.status).toBe(200);
  });

  // 4. Shipment metadata sync
  it('updates address_city/address_pincode on address_update and payment_mode on prepaid', async () => {
    const captured: Array<{ sql: string; binds: unknown[] }> = [];
    const env = makeEnvWithD1({ capturedSql: captured });

    await syncConfirmedShipmentMetadata(env.DB, {
      tenantId: 'tenant_A',
      awb: 'AWB_1',
      action: 'address_update',
      addressCity: 'Bengaluru',
      addressPincode: '560038',
    });
    expect(captured[0].binds[0]).toBe('address_update_confirmed');
    expect(captured[0].binds[2]).toBe('Bengaluru');
    expect(captured[0].binds[3]).toBe('560038');
    expect(captured[0].binds[4]).toBeNull();

    await syncConfirmedShipmentMetadata(env.DB, {
      tenantId: 'tenant_A',
      awb: 'AWB_2',
      action: 'prepaid',
      paymentMode: 'PREPAID',
    });
    expect(captured[1].binds[0]).toBe('prepaid_confirmed');
    expect(captured[1].binds[4]).toBe('PREPAID');
  });

  // 5. Pagination with >100 synthetic shipments
  it('paginates >100 synthetic shipments accurately with bounded page_size and filters', async () => {
    const shipments = Array.from({ length: 120 }, (_, i) => ({
      id: `s_${i}`,
      awb: `DLV${String(i).padStart(4, '0')}`,
      brand: 'boAt',
      reason_code: 'ADDRESS_ISSUE',
      status: 'open',
    }));
    const env = makeEnvWithD1({ shipments });
    const token = await createSessionToken(
      { email: 'ops@test.local', tenantId: 'tenant_A', role: 'ops_lead', exp: Date.now() + 60_000 },
      env
    );

    const resP5 = await app.request(
      '/api/ops/shipments?page=5&page_size=25&brand=boAt&status=open',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(resP5.status).toBe(200);
    const body = (await resP5.json()) as {
      data: unknown[];
      pagination: { page: number; page_size: number; total: number; total_pages: number; has_next: boolean; has_prev: boolean };
    };
    expect(body.data.length).toBe(20);
    expect(body.pagination.total).toBe(120);
    expect(body.pagination.total_pages).toBe(5);
    expect(body.pagination.has_next).toBe(false);
    expect(body.pagination.has_prev).toBe(true);
  });

  // 6. Natural-language address extraction (former known issue #5 now fixed!)
  it('parses natural-language addresses with opposite/behind/beside/Hinglish/Hindi/Tamil delimiters', () => {
    const en = extractAddress('12B, MG Road, opposite City Mall, Bengaluru 560001');
    expect(en?.complete).toBe(true);
    expect(en?.line1).toBe('12B, MG Road');
    expect(en?.landmark).toBe('City Mall');
    expect(en?.pincode).toBe('560001');

    const behind = extractAddress('House 7, Lake View Street, behind Metro Station, 400021');
    expect(behind?.complete).toBe(true);
    expect(behind?.landmark).toBe('Metro Station');

    const hinglish = extractAddress('Flat 4, Civil Lines, Metro Gate ke saamne, 110016');
    expect(hinglish?.complete).toBe(true);
    expect(hinglish?.landmark).toBe('Metro Gate');

    const hi = extractAddress('मकान 9, गांधी नगर, मंदिर के सामने, 226010');
    expect(hi?.complete).toBe(true);
    expect(hi?.landmark).toBe('मंदिर');

    const ta = extractAddress('வீடு 5, அண்ணா சாலை, பள்ளி எதிரில், 600020');
    expect(ta?.complete).toBe(true);
    expect(ta?.landmark).toBe('பள்ளி');
  });

  it('rejects OTPs, bare 6-digit numbers, and order IDs from being classified as addresses', () => {
    expect(extractAddress('560038')).toBeUndefined();
    expect(extractAddress('My OTP is 482910')).toBeUndefined();
    expect(extractAddress('Order ID 982341 delayed')).toBeUndefined();
    expect(extractAddress('Tracking number 400021')).toBeUndefined();

    // Missing landmark must NOT be invented
    const noLandmark = extractAddress('12B, MG Road, Bengaluru 560001');
    expect(noLandmark?.landmark).toBeUndefined();
    expect(noLandmark?.complete).toBe(false);
  });

  // 7. 429 & 503 exhaustion
  it('throws TmsRateLimitError after exhausting 429 retries and TmsHttpError after 503 retries', async () => {
    const client429 = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'test-key',
      keyFingerprint: 'fp-429-exhaust',
      tenantId: 't1',
      maxRetries: 1,
      baseDelayMs: 1,
      sleepImpl: async () => undefined,
      fetchImpl: vi.fn(async () => new Response('limit', { status: 429, headers: { 'Retry-After': '0' } })) as unknown as typeof fetch,
    });
    await expect(client429.listNdrs({ page: 1 })).rejects.toBeInstanceOf(TmsRateLimitError);

    const client503 = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'test-key',
      keyFingerprint: 'fp-503-exhaust',
      tenantId: 't1',
      maxRetries: 1,
      baseDelayMs: 1,
      sleepImpl: async () => undefined,
      fetchImpl: vi.fn(async () => new Response('down', { status: 503 })) as unknown as typeof fetch,
    });
    await expect(client503.listNdrs({ page: 1 })).rejects.toBeInstanceOf(TmsHttpError);
  });

  // 8. Token verification, confirmation bypass & AI quota enforcement
  it('rejects expired/tampered tokens, blocks confirmation bypass, and enforces AI daily quota', async () => {
    const env = makeEnvWithD1({ aiLogsCount: 500, aiRun: vi.fn() });
    const expired = await createSessionToken(
      { email: 'ops@test.local', tenantId: 't1', role: 'ops_lead', exp: Date.now() - 1000 },
      env
    );
    expect(await verifySessionToken(expired, env)).toBeNull();
    expect(await verifySessionToken('bad.token', env)).toBeNull();

    const tms = new MockTmsClient();
    const ctx: ConversationContext = {
      id: 'c_bypass',
      tenantId: 't1',
      awb: 'DLVMOCK100001',
      brand: 'boAt',
      reasonCode: 'CUSTOMER_NOT_REACHABLE',
      language: 'en',
      state: 'opening_sent',
      pendingAction: null,
      optedOut: false,
      humanTakeover: false,
    };
    const bypass = await processCustomerTurn({ ctx, text: 'Yes, correct', tms, useWorkersAi: false });
    expect(bypass.actionExecuted).toBeUndefined();
    expect(tms.writeLog.length).toBe(0);

    const quotaOut = await classifyWithWorkersAi(env, 't1', 'c_q', 'maybe later', 'en');
    expect(quotaOut.status).toBe('quota_exceeded');
    expect(quotaOut.usedAi).toBe(false);
  });
});
