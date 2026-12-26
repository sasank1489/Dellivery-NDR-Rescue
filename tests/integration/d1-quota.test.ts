import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../../src/server/index.ts';
import type { Env } from '../../src/server/env.ts';
import { isD1QuotaError } from '../../src/server/db-errors.ts';
import {
  clearMetricsCacheForTests,
  getCachedDashboardMetrics,
  invalidateMetricsCache,
} from '../../src/server/services/analytics.ts';
import { createSessionToken } from '../../src/server/services/auth.ts';
import { pollNdrBatch } from '../../src/server/services/poller.ts';
import type { TmsClient } from '../../src/server/tms/types.ts';

function makeBatchDb(opts: {
  batchImpl?: (stmts: unknown[]) => Promise<Array<{ results: unknown[] }>>;
  knownAwbs?: Array<{ awb: string; attempt_no: number; reason_code: string }>;
  throwQuotaOnRun?: boolean;
}) {
  const batchSpy = vi.fn(
    opts.batchImpl ??
      (async () => [
        { results: [{ total: 10, confirmed_deliveries: 2 }] },
        { results: [{ contacted: 8, resolved: 5, rescued: 4, rto_confirmed: 1, pending: 2, escalated: 1, opt_outs: 0 }] },
        { results: [{ reason_code: 'ADDRESS_ISSUE', count: 5 }] },
        { results: [{ language: 'en', count: 8 }] },
        { results: [{ brand: 'boAt', count: 10, rescued: 4 }] },
        { results: [{ ai_calls: 2, total_cost: 0 }] },
        { results: [] },
      ])
  );
  const runSpy = vi.fn(async () => {
    if (opts.throwQuotaOnRun) {
      throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
    }
    return { success: true };
  });
  const allSpy = vi.fn(async () => ({ results: opts.knownAwbs ?? [] }));

  const db = {
    batch: batchSpy,
    prepare: () => ({
      bind: () => ({
        first: async () => null,
        all: allSpy,
        run: runSpy,
      }),
    }),
  } as unknown as D1Database;

  return { db, batchSpy, runSpy, allSpy };
}

describe('D1 free-tier quota optimization & graceful 503 handling', () => {
  beforeEach(() => {
    clearMetricsCacheForTests();
  });

  it('detects exact Cloudflare D1 daily row-read and row-write quota errors', () => {
    expect(
      isD1QuotaError(new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit."))
    ).toBe(true);
    expect(
      isD1QuotaError(new Error("D1_ERROR: exceeded D1's free tier daily row write limit"))
    ).toBe(true);
    expect(isD1QuotaError(new Error('network timeout'))).toBe(false);
  });

  it('caches dashboard metrics per tenant, deduplicates concurrent calls, and isolates tenants', async () => {
    const { db, batchSpy } = makeBatchDb({});

    // 5 concurrent loads for tenant_A share exactly 1 D1 batch()
    const resultsA = await Promise.all(
      Array.from({ length: 5 }, () => getCachedDashboardMetrics(db, 'tenant_A'))
    );
    expect(batchSpy).toHaveBeenCalledTimes(1);
    expect(resultsA[0].metrics.totalNdrs).toBe(10);

    // Subsequent call within TTL hits memory cache (still 1 batch call)
    const hitA = await getCachedDashboardMetrics(db, 'tenant_A');
    expect(hitA.cached).toBe(true);
    expect(batchSpy).toHaveBeenCalledTimes(1);

    // Separate tenant_B does NOT reuse tenant_A's cache
    await getCachedDashboardMetrics(db, 'tenant_B');
    expect(batchSpy).toHaveBeenCalledTimes(2);

    // Invalidating tenant_A forces recompute on A only
    invalidateMetricsCache('tenant_A');
    await getCachedDashboardMetrics(db, 'tenant_A');
    expect(batchSpy).toHaveBeenCalledTimes(3);
    const hitB = await getCachedDashboardMetrics(db, 'tenant_B');
    expect(hitB.cached).toBe(true);
    expect(batchSpy).toHaveBeenCalledTimes(3);
  });

  it('serves stale cached snapshot honestly when D1 daily quota is exhausted', async () => {
    let failQuota = false;
    const { db } = makeBatchDb({
      batchImpl: async () => {
        if (failQuota) {
          throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
        }
        return [
          { results: [{ total: 42, confirmed_deliveries: 3 }] },
          { results: [{ contacted: 30, resolved: 20, rescued: 15, rto_confirmed: 5, pending: 10, escalated: 0, opt_outs: 0 }] },
          { results: [] },
          { results: [] },
          { results: [] },
          { results: [{ ai_calls: 1, total_cost: 0 }] },
          { results: [] },
        ];
      },
    });

    const fresh = await getCachedDashboardMetrics(db, 'tenant_stale');
    expect(fresh.stale).toBe(false);
    expect(fresh.metrics.totalNdrs).toBe(42);

    invalidateMetricsCache('tenant_stale');
    failQuota = true;

    const stale = await getCachedDashboardMetrics(db, 'tenant_stale');
    expect(stale.stale).toBe(true);
    expect(stale.cached).toBe(true);
    expect(stale.metrics.totalNdrs).toBe(42);
  });

  it('returns structured HTTP 503 with Retry-After when quota is exhausted without cache', async () => {
    const { db } = makeBatchDb({
      batchImpl: async () => {
        throw new Error("D1_ERROR: Your account has exceeded D1's free tier daily row read limit.");
      },
    });
    const env = {
      DB: db,
      SESSION_SECRET: 'test-session-secret-32-chars-min!!',
      DEMO_OPS_EMAIL: 'ops@test.local',
      DEMO_OPS_PASSWORD: 'pw',
    } as Env;
    const token = await createSessionToken(
      { email: 'ops@test.local', tenantId: 'tenant_no_cache', role: 'ops_lead', exp: Date.now() + 60_000 },
      env
    );

    const res = await app.request(
      '/api/ops/dashboard',
      { headers: { Authorization: `Bearer ${token}` } },
      env
    );
    expect(res.status).toBe(503);
    expect(res.headers.get('Retry-After')).toBeTruthy();
    const body = (await res.json()) as { code: string };
    expect(body.code).toBe('D1_QUOTA_EXCEEDED');
  });

  it('skips unchanged already-known shipments during cron polling to avoid redundant D1 writes', async () => {
    const { db, runSpy } = makeBatchDb({
      knownAwbs: [{ awb: 'AWB_KNOWN_1', attempt_no: 1, reason_code: 'ADDRESS_ISSUE' }],
    });
    const tms: TmsClient = {
      mode: 'mock',
      keyFingerprint: 'fp-skip',
      async listNdrs() {
        return {
          data: [
            {
              ndr_id: 'NDR1',
              awb: 'AWB_KNOWN_1',
              brand: 'boAt',
              reason_code: 'ADDRESS_ISSUE',
              attempt_no: 1,
              attempted_at: new Date().toISOString(),
              payment_mode: 'COD',
              cod_amount: 500,
              customer: { name: 'A', phone: '9000000000', preferred_language: 'en' },
              address: { line1: 'L1', city: 'Mumbai', pincode: '400021' },
            },
          ],
          page: 1,
          per_page: 50,
          next_page: null,
        };
      },
      async getShipment() { return null; },
      async checkPincode(p) { return { pincode: p, serviceable: true }; },
      async scheduleReattempt(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async updateAddress(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async convertToPrepaid(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async markRto(_a, _r, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async optOut(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
    };

    const res = await pollNdrBatch({ DB: db } as Env, 'tenant_skip', tms, { maxPages: 1 });
    expect(res.polled).toBe(1);
    expect(res.createdConversations).toBe(0);
    // Only sync_state update (and 1st ensureDefaultTenant) runs — no shipment/brand/conversation/opt_out upsert!
    expect(runSpy.mock.calls.length).toBeLessThanOrEqual(2);
  });
});
