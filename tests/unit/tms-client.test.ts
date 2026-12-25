import { describe, expect, it, vi } from 'vitest';
import { InMemoryRateLimiter, RealTmsClient } from '../../src/server/tms/real-client.ts';
import { TmsRateLimitError, type IdempotencyStore } from '../../src/server/tms/types.ts';

function makeInMemoryIdemp(): IdempotencyStore {
  const map = new Map<string, {
    key: string;
    status: 'in_flight' | 'succeeded' | 'uncertain' | 'failed';
    response_json: string | null;
    request_payload_json: string;
    attempts: number;
  }>();
  return {
    async get(key) {
      return map.get(key) ?? null;
    },
    async upsert(rec) {
      map.set(rec.key, {
        key: rec.key,
        status: rec.status,
        response_json: rec.response_json ?? null,
        request_payload_json: rec.request_payload_json,
        attempts: rec.attempts ?? 1,
      });
    },
  };
}

describe('RealTmsClient resilience', () => {
  it('enforces max 30 req/min rate limit', async () => {
    const limiter = new InMemoryRateLimiter();
    for (let i = 0; i < 30; i++) {
      await limiter.acquire('fp-1', 30);
    }
    await expect(limiter.acquire('fp-1', 30)).rejects.toBeInstanceOf(TmsRateLimitError);
  });

  it('retries on 429 and 500 with backoff', async () => {
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls++;
      if (calls === 1) return new Response('rate limited', { status: 429, headers: { 'Retry-After': '0' } });
      if (calls === 2) return new Response('boom', { status: 500 });
      return new Response(JSON.stringify({ data: [], page: 1, per_page: 50, next_page: null }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    const client = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'secret',
      keyFingerprint: 'fp-retry',
      tenantId: 't1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      sleepImpl: async () => undefined,
      baseDelayMs: 1,
    });

    const page = await client.listNdrs({ status: 'open', page: 1, perPage: 50 });
    expect(calls).toBe(3);
    expect(page.next_page).toBeNull();
  });

  it('prevents duplicate reschedules via persistent idempotency key', async () => {
    const store = makeInMemoryIdemp();
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true, status: 'reattempt_scheduled' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    );

    const client = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'secret',
      keyFingerprint: 'fp-idemp',
      tenantId: 't1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      idempotencyStore: store,
    });

    const first = await client.scheduleReattempt(
      'AWB1',
      { date: '2026-12-26', slot: 'evening' },
      'idemp-key-123'
    );
    const second = await client.scheduleReattempt(
      'AWB1',
      { date: '2026-12-26', slot: 'evening' },
      'idemp-key-123'
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(second.deduplicated).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reconciles lost response after successful write via GET shipment read-back', async () => {
    const store = makeInMemoryIdemp();
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        throw new Error('socket hang up');
      }
      if (url.includes('/v1/shipments/AWB2')) {
        return new Response(
          JSON.stringify({
            awb: 'AWB2',
            status: 'reattempt_scheduled',
            reattempt_date: '2026-12-26',
            reattempt_slot: 'morning',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('not found', { status: 404 });
    });

    const client = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'secret',
      keyFingerprint: 'fp-recon',
      tenantId: 't1',
      fetchImpl: fetchMock as unknown as typeof fetch,
      idempotencyStore: store,
      maxRetries: 0,
    });

    const res = await client.scheduleReattempt(
      'AWB2',
      { date: '2026-12-26', slot: 'morning' },
      'idemp-recon-1'
    );
    expect(res.ok).toBe(true);
    expect(res.reconciled).toBe(true);
    const persisted = await store.get('idemp-recon-1');
    expect(persisted?.status).toBe('succeeded');
  });

  it('handles pagination cursor next_page properly', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      const page = url.includes('page=2') ? 2 : 1;
      return new Response(
        JSON.stringify({
          data: [{ awb: `AWB-${page}`, ndr_id: `NDR-${page}` }],
          page,
          per_page: 50,
          next_page: page === 1 ? 2 : null,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    });

    const client = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'secret',
      keyFingerprint: 'fp-page',
      tenantId: 't1',
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const p1 = await client.listNdrs({ status: 'open', page: 1, perPage: 50 });
    expect(p1.next_page).toBe(2);
    const p2 = await client.listNdrs({ status: 'open', page: p1.next_page!, perPage: 50 });
    expect(p2.next_page).toBeNull();
  });

  it('never invokes fetch with RealTmsClient instance as `this` (workerd Illegal invocation regression)', async () => {
    const strictWorkerdFetch = function (
      this: unknown,
      _input: RequestInfo | URL,
      _init?: RequestInit
    ): Promise<Response> {
      if (this !== undefined && this !== globalThis) {
        throw new TypeError("Illegal invocation: function called with incorrect `this` reference.");
      }
      return Promise.resolve(
        new Response(JSON.stringify({ awb: 'AWB_WK', brand: 'boAt', status: 'open' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        })
      );
    };

    const client = new RealTmsClient({
      baseUrl: 'https://tms.test',
      apiKey: 'secret',
      keyFingerprint: 'fp-workerd',
      tenantId: 't1',
      fetchImpl: strictWorkerdFetch as unknown as typeof fetch,
    });

    const shipment = await client.getShipment('AWB_WK');
    expect(shipment?.awb).toBe('AWB_WK');
  });
});
