import { describe, expect, it } from 'vitest';
import { pollNdrBatch } from '../../src/server/services/poller.ts';
import type { Env } from '../../src/server/env.ts';
import { TmsRateLimitError, type TmsClient, type TmsNdrEvent } from '../../src/server/tms/types.ts';

function createMinimalD1(): D1Database {
  const syncState = new Map<string, { next_page: number; last_error: string | null }>();
  const makeStmt = (sql: string, binds: unknown[] = []) => ({
    bind: (...args: unknown[]) => makeStmt(sql, args),
    first: async <T,>() => {
      if (sql.includes('SELECT next_page FROM sync_state')) {
        return (syncState.get(String(binds[0])) ?? null) as unknown as T;
      }
      if (sql.includes('SELECT id FROM conversations') || sql.includes('SELECT id FROM opt_outs')) {
        return null;
      }
      return null;
    },
    all: async () => ({ results: [] }),
    run: async () => {
      if (sql.includes('INSERT INTO sync_state')) {
        syncState.set(String(binds[0]), {
          next_page: Number(binds[1]),
          last_error: binds[4] ? String(binds[4]) : null,
        });
      }
      return { success: true };
    },
  });
  return { prepare: (sql: string) => makeStmt(sql) } as unknown as D1Database;
}

function fakeEvent(idx: number): TmsNdrEvent {
  return {
    ndr_id: `NDR${idx}`,
    awb: `AWB${idx}`,
    brand: 'boAt',
    reason_code: 'CUSTOMER_NOT_REACHABLE',
    attempt_no: 1,
    attempted_at: new Date().toISOString(),
    payment_mode: 'COD',
    cod_amount: 500,
    customer: { name: 'Test', phone: '9000000000', preferred_language: 'en' },
    address: { line1: 'Line 1', city: 'Mumbai', pincode: '400021' },
  };
}

describe('Bounded multi-page NDR polling', () => {
  it('drains up to maxPages (4 pages = 200 NDRs) in a single cron run', async () => {
    let pageCalls = 0;
    const tms: TmsClient = {
      mode: 'mock',
      keyFingerprint: 'fp-batch',
      async listNdrs({ page = 1 }) {
        pageCalls++;
        const data = Array.from({ length: 50 }, (_, i) => fakeEvent((page - 1) * 50 + i));
        return { data, page, per_page: 50, next_page: page < 10 ? page + 1 : null };
      },
      async getShipment() { return null; },
      async checkPincode(p) { return { pincode: p, serviceable: true }; },
      async scheduleReattempt(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async updateAddress(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async convertToPrepaid(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async markRto(_a, _r, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async optOut(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
    };

    const env = { DB: createMinimalD1() } as Env;
    const res = await pollNdrBatch(env, 't_batch', tms, { maxPages: 4 });
    expect(pageCalls).toBe(4);
    expect(res.pagesFetched).toBe(4);
    expect(res.polled).toBe(200);
    expect(res.nextPage).toBe(5);
    expect(res.rateLimited).toBe(false);
  });

  it('stops gracefully without crashing when TMS rate limit is hit mid-batch', async () => {
    let pageCalls = 0;
    const tms: TmsClient = {
      mode: 'mock',
      keyFingerprint: 'fp-rl',
      async listNdrs({ page = 1 }) {
        pageCalls++;
        if (pageCalls === 3) throw new TmsRateLimitError('429', 2000);
        return { data: [fakeEvent(page)], page, per_page: 50, next_page: page + 1 };
      },
      async getShipment() { return null; },
      async checkPincode(p) { return { pincode: p, serviceable: true }; },
      async scheduleReattempt(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async updateAddress(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async convertToPrepaid(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async markRto(_a, _r, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async optOut(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
    };

    const env = { DB: createMinimalD1() } as Env;
    const res = await pollNdrBatch(env, 't_rl', tms, { maxPages: 4 });
    expect(res.pagesFetched).toBe(2);
    expect(res.rateLimited).toBe(true);
    expect(res.nextPage).toBe(3);
  });
});
