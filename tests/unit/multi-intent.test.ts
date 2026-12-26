import { describe, expect, it } from 'vitest';
import { addIstDays } from '../../src/shared/dates.ts';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';
import type { TmsClient } from '../../src/server/tms/types.ts';

// Wednesday 2026-12-23 IST -> +1 Thu, +2 Fri, +3 Sat (all valid non-Sunday dates)
const WEDNESDAY = new Date('2026-12-23T06:00:00.000Z');

function ctx(overrides: Partial<ConversationContext> = {}): ConversationContext {
  return {
    id: 'conv_multi_1',
    tenantId: 't_multi',
    awb: 'DLVMOCK100002',
    brand: 'Bewakoof',
    reasonCode: 'ADDRESS_ISSUE',
    city: 'Bengaluru',
    language: 'en',
    state: 'opening_sent',
    pendingAction: null,
    awaitingPinFix: null,
    optedOut: false,
    humanTakeover: false,
    ...overrides,
  };
}

describe('Multi-intent plans, partial failure, conflicts & informal spelling', () => {
  it('plans & executes address_update THEN reattempt in dependency-safe sequence after explicit confirmation', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx(),
      text: 'tomorrow evening and Flat 302, Shanti Apartments, near SBI ATM, 560038',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_confirmation');
    expect(t1.reply).toContain('1) Address update');
    expect(t1.reply).toContain('2) Re-attempt');
    expect(tms.writeLog.length).toBe(0); // Explicit confirmation required!

    const t2 = await processCustomerTurn({
      ctx: ctx({
        state: t1.nextState,
        pendingAction: t1.pendingAction,
        awaitingPinFix: t1.awaitingPinFix,
      }),
      text: 'Yes, correct',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('resolved_rescued');
    expect(t2.actionSucceeded).toBe(true);
    expect(tms.writeLog.map((w) => w.action)).toEqual(['address_update', 'reattempt']);
    const ship = await tms.getShipment('DLVMOCK100002');
    expect(ship?.address?.pincode).toBe('560038');
    expect(ship?.reattempt_date).toBe(addIstDays(WEDNESDAY, 1).dateStr);
    expect(ship?.reattempt_slot).toBe('evening');
  });

  it('plans & executes prepaid THEN reattempt sequentially', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx({ awb: 'DLVMOCK100003', reasonCode: 'COD_NOT_READY' }),
      text: 'Send me a UPI link and deliver tomorrow morning',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_confirmation');
    expect(t1.awaitingPinFix?.plannedActions?.map((a) => a.action)).toEqual(['prepaid', 'reattempt']);

    const t2 = await processCustomerTurn({
      ctx: ctx({
        awb: 'DLVMOCK100003',
        reasonCode: 'COD_NOT_READY',
        state: t1.nextState,
        pendingAction: t1.pendingAction,
        awaitingPinFix: t1.awaitingPinFix,
      }),
      text: 'Yes, correct',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('resolved_rescued');
    expect(t2.paymentLink).toBeTruthy();
    expect(tms.writeLog.map((w) => w.action)).toEqual(['prepaid', 'reattempt']);
  });

  it('reports partial failure honestly without losing a completed address_update', async () => {
    const partialTms: TmsClient = {
      mode: 'mock',
      keyFingerprint: 'fp-partial',
      async listNdrs() { return { data: [], page: 1, per_page: 50, next_page: null }; },
      async getShipment() { return null; },
      async checkPincode(p) { return { pincode: p, serviceable: true, city: 'Bengaluru' }; },
      async updateAddress(_a, _i, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async scheduleReattempt(_a, _i, k) { return { ok: false, status: 503, idempotencyKey: k, error: 'TMS timeout' }; },
      async convertToPrepaid(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async markRto(_a, _r, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async optOut(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
    };

    const t1 = await processCustomerTurn({
      ctx: ctx(),
      text: 'tomorrow evening and Flat 302, Shanti Apartments, near SBI ATM, 560038',
      tms: partialTms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    const t2 = await processCustomerTurn({
      ctx: ctx({
        state: t1.nextState,
        pendingAction: t1.pendingAction,
        awaitingPinFix: t1.awaitingPinFix,
      }),
      text: 'Yes, correct',
      tms: partialTms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });

    expect(t2.nextState).toBe('escalated');
    expect(t2.actionSucceeded).toBe(false);
    expect(t2.executedActions?.[0]).toEqual(expect.objectContaining({ action: 'address_update', succeeded: true }));
    expect(t2.executedActions?.[1]).toEqual(expect.objectContaining({ action: 'reattempt', succeeded: false }));
    expect(t2.reply).toContain('Completed:');
    expect(t2.reply).toContain('Pending/Failed (reattempt)');
  });

  it('asks for clarification on conflicting delivery + cancel instructions with zero TMS writes', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: ctx(),
      text: 'Deliver tomorrow evening or just cancel it',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull();
    expect(res.reply.toLowerCase()).toContain('keep the order');
    expect(tms.writeLog.length).toBe(0);
  });

  it('handles informal spelling variants ("tommorow evng", "tmrw mrng")', async () => {
    const tms = new MockTmsClient();
    const r1 = await processCustomerTurn({
      ctx: ctx(),
      text: 'tommorow evng plz',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(r1.nextState).toBe('awaiting_confirmation');
    expect(r1.pendingAction).toEqual(expect.objectContaining({ action: 'reattempt', slot: 'evening' }));

    const r2 = await processCustomerTurn({
      ctx: ctx(),
      text: 'tmrw mrng',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(r2.pendingAction).toEqual(expect.objectContaining({ action: 'reattempt', slot: 'morning' }));
  });

  it('preserves ALL outstanding actions when an intermediate action fails and recovers without repeating succeeded writes', async () => {
    const calls: string[] = [];
    let failPrepaidOnce = true;
    const threeStepTms: TmsClient = {
      mode: 'mock',
      keyFingerprint: 'fp-3step',
      async listNdrs() { return { data: [], page: 1, per_page: 50, next_page: null }; },
      async getShipment() { return null; },
      async checkPincode(p) { return { pincode: p, serviceable: true, city: 'Bengaluru' }; },
      async updateAddress(_a, _i, k) {
        calls.push('address_update');
        return { ok: true, status: 200, idempotencyKey: k };
      },
      async convertToPrepaid(_a, k) {
        calls.push('prepaid');
        if (failPrepaidOnce) {
          failPrepaidOnce = false;
          return { ok: false, status: 503, idempotencyKey: k, error: 'gateway unavailable' };
        }
        return { ok: true, status: 200, idempotencyKey: k, payment_link: 'https://pay.test/ok' };
      },
      async scheduleReattempt(_a, _i, k) {
        calls.push('reattempt');
        return { ok: true, status: 200, idempotencyKey: k };
      },
      async markRto(_a, _r, k) { return { ok: true, status: 200, idempotencyKey: k }; },
      async optOut(_a, k) { return { ok: true, status: 200, idempotencyKey: k }; },
    };

    const t1 = await processCustomerTurn({
      ctx: ctx(),
      text: 'UPI link please, deliver tomorrow evening and Flat 302, Shanti Apartments, near SBI ATM, 560038',
      tms: threeStepTms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_confirmation');
    expect(t1.awaitingPinFix?.plannedActions?.map((a) => a.action)).toEqual([
      'address_update',
      'reattempt',
      'prepaid',
    ]);

    // First confirmation: address_update succeeds, prepaid fails, reattempt is preserved (not yet executed)
    const t2 = await processCustomerTurn({
      ctx: ctx({
        state: t1.nextState,
        pendingAction: t1.pendingAction,
        awaitingPinFix: t1.awaitingPinFix,
      }),
      text: 'Yes, correct',
      tms: threeStepTms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('escalated');
    expect(calls).toEqual(['address_update', 'prepaid']);
    expect(t2.awaitingPinFix?.plannedActions?.map((a) => a.action)).toEqual(['prepaid', 'reattempt']);
    expect(t2.reply).toContain('Remaining pending: reattempt');

    // Recovery confirmation executes ONLY remaining actions — address_update is NOT repeated!
    const t3 = await processCustomerTurn({
      ctx: ctx({
        state: 'awaiting_confirmation',
        pendingAction: t2.pendingAction,
        awaitingPinFix: t2.awaitingPinFix,
      }),
      text: 'Yes, correct',
      tms: threeStepTms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t3.nextState).toBe('resolved_rescued');
    expect(t3.actionSucceeded).toBe(true);
    expect(calls).toEqual(['address_update', 'prepaid', 'prepaid', 'reattempt']);
  });

  it('triggers targeted AM/PM clarification for ambiguous bare clock times across languages', async () => {
    const tms = new MockTmsClient();
    const en = await processCustomerTurn({
      ctx: ctx({ reasonCode: 'CUSTOMER_NOT_REACHABLE' }),
      text: 'Come tomorrow around 7',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(en.nextState).toBe('awaiting_info');
    expect(en.pendingAction).toBeNull();
    expect(en.reply).toMatch(/AM.*PM/i);

    const hinglish = await processCustomerTurn({
      ctx: ctx({ reasonCode: 'CUSTOMER_NOT_REACHABLE', language: 'hinglish' }),
      text: 'kal at 7 bhejo',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(hinglish.nextState).toBe('awaiting_info');
    expect(hinglish.pendingAction).toBeNull();
    expect(hinglish.reply).toMatch(/AM.*PM/i);
  });
});
