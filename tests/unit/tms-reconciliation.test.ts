import { describe, expect, it } from 'vitest';
import { reconcileUncertainWrites } from '../../src/server/services/poller.ts';
import { RealTmsClient } from '../../src/server/tms/real-client.ts';
import { doesShipmentMatchAction } from '../../src/server/tms/reconcile.ts';
import type { IdempotencyStore, TmsClient, TmsShipment } from '../../src/server/tms/types.ts';

describe('Shared TMS reconciliation logic & retry safety', () => {
  it('matches real TMS next_attempt { date, slot } structure', () => {
    const shipment = {
      awb: 'DLV19CB101894',
      brand: 'Mamaearth',
      status: 'REATTEMPT_SCHEDULED',
      next_attempt: { date: '2026-12-28', slot: 'evening' },
    } as unknown as TmsShipment;

    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-28', slot: 'evening' })
    ).toBe(true);
    // Case-insensitive slot comparison
    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-28', slot: 'EVENING' })
    ).toBe(true);
  });

  it('rejects mismatched date or slot even when next_attempt exists', () => {
    const shipment = {
      awb: 'DLV19CB101894',
      brand: 'Mamaearth',
      status: 'REATTEMPT_SCHEDULED',
      next_attempt: { date: '2026-12-28', slot: 'evening' },
    } as unknown as TmsShipment;

    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-29', slot: 'evening' })
    ).toBe(false);
    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-28', slot: 'morning' })
    ).toBe(false);
  });

  it('returns false when next_attempt is null/missing and no matching timeline exists', () => {
    const shipment = {
      awb: 'DLV19CB101775',
      brand: 'Bombay Shaving Co',
      status: 'NDR',
      next_attempt: null,
      timeline: [{ event: 'DELIVERY_FAILED', timestamp: '2026-12-21T22:47:14.737Z' }],
    } as unknown as TmsShipment;

    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-28', slot: 'morning' })
    ).toBe(false);
  });

  it('preserves backward compatibility with flat reattempt_date/reattempt_slot', () => {
    const shipment: TmsShipment = {
      awb: 'DLVMOCK100001',
      brand: 'boAt',
      status: 'reattempt_scheduled',
      reattempt_date: '2026-12-28',
      reattempt_slot: 'morning',
    };
    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-28', slot: 'morning' })
    ).toBe(true);
    expect(
      doesShipmentMatchAction(shipment, 'reattempt', { date: '2026-12-28', slot: 'evening' })
    ).toBe(false);
  });

  it('treats PREPAID_PENDING payment_mode as reconciled prepaid conversion', () => {
    const shipment: TmsShipment = {
      awb: 'DLV19CB100233',
      brand: 'Plum',
      status: 'NDR',
      payment_mode: 'PREPAID_PENDING',
    };
    expect(doesShipmentMatchAction(shipment, 'prepaid', { mode: 'prepaid' })).toBe(true);
  });

  it('reconcileUncertainWrites reconciles next_attempt matches and leaves non-matches uncertain', async () => {
    const updatedKeys: string[] = [];
    const mockDb = {
      prepare: (sql: string) => ({
        bind: (...args: unknown[]) => ({
          all: async () => {
            if (sql.includes('FROM idempotency_keys')) {
              return {
                results: [
                  {
                    key: 'k_match',
                    awb: 'AWB_MATCH',
                    action: 'reattempt',
                    request_payload_json: JSON.stringify({ date: '2026-12-28', slot: 'evening' }),
                  },
                  {
                    key: 'k_miss',
                    awb: 'AWB_MISS',
                    action: 'reattempt',
                    request_payload_json: JSON.stringify({ date: '2026-12-29', slot: 'morning' }),
                  },
                ],
              };
            }
            return { results: [] };
          },
          run: async () => {
            if (sql.includes('UPDATE idempotency_keys SET status =')) {
              updatedKeys.push(String(args[2]));
            }
            return { success: true };
          },
        }),
      }),
    } as unknown as D1Database;

    const mockTms: Partial<TmsClient> = {
      getShipment: async (awb) => {
        if (awb === 'AWB_MATCH') {
          return {
            awb,
            brand: 'Test',
            status: 'REATTEMPT_SCHEDULED',
            next_attempt: { date: '2026-12-28', slot: 'evening' },
          } as unknown as TmsShipment;
        }
        return {
          awb,
          brand: 'Test',
          status: 'NDR',
          next_attempt: null,
        } as unknown as TmsShipment;
      },
    };

    const res = await reconcileUncertainWrites(
      { DB: mockDb },
      'tenant_test',
      mockTms as TmsClient
    );
    expect(res).toEqual({ checked: 2, reconciled: 1 });
    expect(updatedKeys).toEqual(['k_match']);
  });

  it('always reuses identical Idempotency-Key across HTTP 500 retries and prevents duplicate claim', async () => {
    const seenKeys: string[] = [];
    const storeMap = new Map<string, { status: string; response_json: string | null }>();
    const store: IdempotencyStore = {
      get: async (key) => {
        const v = storeMap.get(key);
        return v
          ? { key, tenant_id: 't1', awb: 'AWB1', action: 'reattempt', request_payload_json: '{}', status: v.status as 'in_flight' | 'succeeded' | 'failed' | 'uncertain', attempts: 1, response_json: v.response_json }
          : null;
      },
      claim: async (entry) => {
        if (storeMap.has(entry.key)) {
          return { acquired: false, status: storeMap.get(entry.key)!.status as 'in_flight' };
        }
        storeMap.set(entry.key, { status: 'in_flight', response_json: null });
        return { acquired: true, attempts: 1 };
      },
      upsert: async (entry) => {
        storeMap.set(entry.key, { status: entry.status, response_json: entry.response_json ?? null });
      },
    };

    const client = new RealTmsClient({
      baseUrl: 'https://sandbox.example',
      apiKey: 'k',
      keyFingerprint: 'fp',
      tenantId: 't1',
      idempotencyStore: store,
      maxRetries: 2,
      baseDelayMs: 1,
      sleepImpl: async () => {},
      fetchImpl: async (url, init) => {
        if (String(url).includes('/reattempt')) {
          const h = new Headers(init?.headers);
          seenKeys.push(h.get('Idempotency-Key') || '');
          return new Response(
            JSON.stringify({ error: { code: 'INTERNAL', message: 'Upstream timeout' } }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify({ awb: 'AWB1', status: 'NDR', next_attempt: null }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const first = await client.scheduleReattempt(
      'AWB1',
      { date: '2026-12-28', slot: 'evening' },
      'idem_same_key'
    );
    expect(first.ok).toBe(false);
    expect(storeMap.get('idem_same_key')?.status).toBe('uncertain');
    // Every retry sent the exact same Idempotency-Key
    expect(seenKeys).toEqual(['idem_same_key', 'idem_same_key', 'idem_same_key']);

    // Second concurrent/duplicate call is blocked before hitting network
    const second = await client.scheduleReattempt(
      'AWB1',
      { date: '2026-12-28', slot: 'evening' },
      'idem_same_key'
    );
    expect(second.ok).toBe(false);
    expect(second.status).toBe(409);
    expect(seenKeys.length).toBe(3); // Zero extra POSTs!
  });
});
