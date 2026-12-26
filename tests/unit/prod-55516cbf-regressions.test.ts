import { describe, expect, it } from 'vitest';
import { buildRedactedAiContext } from '../../src/server/agent/ai-client.ts';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';
import { RealTmsClient } from '../../src/server/tms/real-client.ts';
import { TmsHttpError } from '../../src/server/tms/types.ts';

// Saturday 2026-12-26 11:30 IST
const DEC_26_IST = new Date('2026-12-26T06:00:00.000Z');

function makeCtx(overrides: Partial<ConversationContext> = {}): ConversationContext {
  return {
    id: 'conv_prod_reg',
    tenantId: 'tenant_prod',
    awb: 'DLVMOCK100001',
    brand: 'Bombay Shaving Co',
    reasonCode: 'FUTURE_DELIVERY_REQUESTED',
    city: 'Lucknow',
    language: 'en',
    state: 'opening_sent',
    pendingAction: null,
    awaitingPinFix: null,
    optedOut: false,
    humanTakeover: false,
    ...overrides,
  };
}

describe('Live production regressions (deployment 55516cbf)', () => {
  it('"29 is perfect" on Dec 26 2026 resolves to 2026-12-29 even without prior offeredDates', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: '29 is perfect',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.awaitingPinFix?.draftDate).toBe('2026-12-29');
    expect(res.awaitingPinFix?.awaitingSlot).toBe(true);
    expect(res.reply.toLowerCase()).not.toContain('only schedule re-attempts');
    expect(res.reply).toContain('2026-12-29');
  });

  it('recognizes combined date + AM in "2026-12-29,am", "29 dec AM", and "dec 28 am"', async () => {
    const tms = new MockTmsClient();

    const r1 = await processCustomerTurn({
      ctx: makeCtx(),
      text: '2026-12-29,am',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(r1.nextState).toBe('awaiting_confirmation');
    expect(r1.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: '2026-12-29', slot: 'morning' })
    );

    const r2 = await processCustomerTurn({
      ctx: makeCtx(),
      text: '29 dec AM',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(r2.nextState).toBe('awaiting_confirmation');
    expect(r2.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: '2026-12-29', slot: 'morning' })
    );

    const r3 = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'dec 28 am',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(r3.nextState).toBe('awaiting_confirmation');
    expect(r3.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: '2026-12-28', slot: 'morning' })
    );
  });

  it('does NOT misinterpret English verb "I am" as morning slot', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'I am not free on dec 28',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(res.pendingAction).toBeNull();
    expect(res.awaitingPinFix?.draftSlot).toBeUndefined();
    expect(res.awaitingPinFix?.awaitingSlot).toBe(true);
  });

  it('includes TodayIST and ValidReattemptDates in redacted AI context', () => {
    const summary = buildRedactedAiContext({
      state: 'opening_sent',
      todayIst: '2026-12-26',
      validDates: ['2026-12-26', '2026-12-28', '2026-12-29'],
      awaitingConfirmation: false,
    });
    expect(summary).toContain('TodayIST: 2026-12-26');
    expect(summary).toContain('ValidReattemptDates: 2026-12-26, 2026-12-28, 2026-12-29');
  });

  it('handles upstream TMS HTTP 500 on confirmed reattempt without faking success', async () => {
    const tms = new MockTmsClient();
    tms.scheduleReattempt = async (_awb, _input, key) => ({
      ok: false,
      status: 503,
      idempotencyKey: key,
      error: 'TMS server error 500',
    });

    const res = await processCustomerTurn({
      ctx: makeCtx({
        state: 'awaiting_confirmation',
        pendingAction: { action: 'reattempt', date: '2026-12-28', slot: 'morning' },
      }),
      text: 'yes',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('escalated');
    expect(res.actionSucceeded).toBe(false);
    expect(res.executedActions?.[0]?.error).toBe('TMS server error 500');
    expect(res.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: '2026-12-28', slot: 'morning' })
    );
  });

  it('reconciles real TMS next_attempt response shape on lost write response', async () => {
    let calls = 0;
    const real = new RealTmsClient({
      baseUrl: 'https://sandbox.example',
      apiKey: 'test-key',
      keyFingerprint: 'fp_test',
      tenantId: 't_test',
      maxRetries: 0,
      fetchImpl: async (url) => {
        calls++;
        if (String(url).includes('/reattempt')) {
          throw new Error('network drop');
        }
        return new Response(
          JSON.stringify({
            awb: 'DLV19CB101775',
            status: 'REATTEMPT_SCHEDULED',
            next_attempt: { date: '2026-12-28', slot: 'morning' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
    });
    const res = await real.scheduleReattempt(
      'DLV19CB101775',
      { date: '2026-12-28', slot: 'morning' },
      'k_reconcile_1'
    );
    expect(calls).toBe(2);
    expect(res.ok).toBe(true);
    expect(res.reconciled).toBe(true);
  });

  it('523225 unserviceable wording does not urge changing PIN without an alternative delivery address', async () => {
    const tms = new MockTmsClient();
    tms.checkPincode = async () => ({ pincode: '523225', serviceable: false });
    const unserv = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002' }),
      text: 'deliver to rgukt iit ongole, 523225, dec 28 am',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(unserv.reply.toLowerCase()).toContain('valid india post pincode');
    expect(unserv.reply.toLowerCase()).toContain('genuine alternative delivery address');

    // Distinguish HTTP 500 temporary timeout
    tms.checkPincode = async () => {
      throw new TmsHttpError(500, 'Upstream timeout');
    };
    const timeoutRes = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002' }),
      text: 'deliver to rgukt iit ongole, 523225, dec 28 am',
      tms,
      baseDate: DEC_26_IST,
      useWorkersAi: false,
    });
    expect(timeoutRes.nextState).toBe('escalated');
    expect(timeoutRes.reply.toLowerCase()).toContain('temporarily unavailable');
  });
});
