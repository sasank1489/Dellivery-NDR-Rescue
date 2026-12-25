import { describe, expect, it, vi } from 'vitest';
import { app } from '../../src/server/index.ts';
import type { Env } from '../../src/server/env.ts';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import { RealTmsClient } from '../../src/server/tms/real-client.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';
import type {
  IdempotencyClaimResult,
  IdempotencyRecord,
  IdempotencyStore,
} from '../../src/server/tms/types.ts';
import { createSessionToken, verifySessionToken } from '../../src/server/services/auth.ts';

function makeRaceSafeStore(): IdempotencyStore & {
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
      if (prev?.status === 'succeeded') return;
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

describe('Controlled concurrency & auth cookie verification', () => {
  it('fires exactly one TMS POST under 5 simultaneous identical write requests', async () => {
    const store = makeRaceSafeStore();
    let release!: () => void;
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const fetchMock = vi.fn(async () => {
      await gate;
      return new Response(JSON.stringify({ ok: true, status: 'reattempt_scheduled' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const clients = Array.from({ length: 5 }, () =>
      new RealTmsClient({
        baseUrl: 'https://tms.test',
        apiKey: 'k',
        keyFingerprint: 'fp-5way',
        tenantId: 't1',
        fetchImpl: fetchMock as unknown as typeof fetch,
        idempotencyStore: store,
      })
    );

    const promises = clients.map((c) =>
      c.scheduleReattempt('AWB_5WAY', { date: '2026-12-26', slot: 'morning' }, 'idem-5way')
    );

    await new Promise((r) => setTimeout(r, 15));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    release();

    const results = await Promise.all(promises);
    const okCount = results.filter((r) => r.ok).length;
    const conflictCount = results.filter((r) => !r.ok && r.status === 409).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(4);
    expect(store.records.get('idem-5way')?.status).toBe('succeeded');
  });

  it('prevents duplicate customer confirmations from creating duplicate TMS mutations', async () => {
    const tms = new MockTmsClient();
    const pendingCtx: ConversationContext = {
      id: 'conv_dup_confirm',
      tenantId: 't1',
      awb: 'DLVMOCK100001',
      brand: 'boAt',
      reasonCode: 'CUSTOMER_NOT_REACHABLE',
      language: 'en',
      state: 'awaiting_confirmation',
      pendingAction: { action: 'reattempt', date: '2026-12-26', slot: 'evening' },
      optedOut: false,
      humanTakeover: false,
    };

    const first = await processCustomerTurn({
      ctx: pendingCtx,
      text: 'Yes, correct',
      tms,
      useWorkersAi: false,
    });
    expect(first.actionExecuted).toBe('reattempt');
    expect(first.actionSucceeded).toBe(true);
    expect(tms.writeLog.length).toBe(1);

    // Duplicate confirmation after resolution (cleared pendingAction) does NOT write again
    const second = await processCustomerTurn({
      ctx: {
        ...pendingCtx,
        state: first.nextState,
        pendingAction: first.pendingAction,
      },
      text: 'Yes, correct',
      tms,
      useWorkersAi: false,
    });
    expect(second.actionExecuted).toBeUndefined();
    expect(tms.writeLog.length).toBe(1);
  });

  it('recovers a stale in_flight lock and preserves succeeded records against overwrites', async () => {
    const store = makeRaceSafeStore();
    store.records.set('idem-recov', {
      key: 'idem-recov',
      status: 'in_flight',
      response_json: null,
      request_payload_json: '{}',
      attempts: 1,
      updated_at: new Date(Date.now() - 90_000).toISOString(),
    });

    const reclaim = await store.claim!(
      { key: 'idem-recov', tenant_id: 't1', awb: 'AWB1', action: 'prepaid', request_payload_json: '{}' },
      60_000
    );
    expect(reclaim.acquired).toBe(true);

    await store.upsert({
      key: 'idem-recov',
      tenant_id: 't1',
      awb: 'AWB1',
      action: 'prepaid',
      request_payload_json: '{}',
      status: 'succeeded',
      response_json: JSON.stringify({ payment_link: 'https://pay.test/1' }),
    });

    // Attempted overwrite by stale worker must be rejected
    await store.upsert({
      key: 'idem-recov',
      tenant_id: 't1',
      awb: 'AWB1',
      action: 'prepaid',
      request_payload_json: '{}',
      status: 'failed',
      error_message: 'stale timeout',
    });
    expect(store.records.get('idem-recov')?.status).toBe('succeeded');
    expect(store.records.get('idem-recov')?.response_json).toContain('pay.test/1');
  });

  it('sets Secure cookie on HTTPS login, omits Secure on HTTP localhost, expires tokens, and clears on logout', async () => {
    const dbStub = {
      prepare: () => ({ bind: () => ({ run: async () => ({}), first: async () => null }) }),
    } as unknown as D1Database;
    const env = {
      DB: dbStub,
      SESSION_SECRET: 'test-session-secret-32-chars-min!!',
      DEMO_OPS_EMAIL: 'ops@example.local',
      DEMO_OPS_PASSWORD: 'test-password-only',
    } as Env;

    // HTTPS login includes Secure; HttpOnly; SameSite=Lax
    const httpsLogin = await app.request(
      'https://dellivery-ndr-rescue.example.workers.dev/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ops@example.local', password: 'test-password-only' }),
      },
      env
    );
    expect(httpsLogin.status).toBe(200);
    const httpsCookie = httpsLogin.headers.get('Set-Cookie') ?? '';
    expect(httpsCookie).toContain('HttpOnly');
    expect(httpsCookie).toContain('SameSite=Lax');
    expect(httpsCookie).toContain('Secure');

    // HTTP localhost login omits Secure so local dev works
    const httpLogin = await app.request(
      'http://127.0.0.1:8787/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ops@example.local', password: 'test-password-only' }),
      },
      env
    );
    expect(httpLogin.status).toBe(200);
    const httpCookie = httpLogin.headers.get('Set-Cookie') ?? '';
    expect(httpCookie).toContain('HttpOnly');
    expect(httpCookie).not.toContain('Secure');

    // Expired token rejected
    const expired = await createSessionToken(
      { email: 'ops@example.local', tenantId: 't1', role: 'ops_lead', exp: Date.now() - 5000 },
      env
    );
    expect(await verifySessionToken(expired, env)).toBeNull();

    // Logout clears cookie
    const logout = await app.request(
      'https://dellivery-ndr-rescue.example.workers.dev/api/auth/logout',
      { method: 'POST' },
      env
    );
    expect(logout.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(logout.headers.get('Set-Cookie')).toContain('Secure');

    // Fail-closed when secrets are missing
    const missingRes = await app.request(
      'https://dellivery-ndr-rescue.example.workers.dev/api/auth/login',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'ops@example.local', password: 'test-password-only' }),
      },
      { DB: dbStub } as Env
    );
    expect(missingRes.status).toBe(503);
  });
});
