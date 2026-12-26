import { describe, expect, it } from 'vitest';
import { addIstDays } from '../../src/shared/dates.ts';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';

// Friday 2026-12-25 IST -> +1 is Sat 2026-12-26, +2 is Sun 2026-12-27 (invalid!), +3 is Mon 2026-12-28
const FRIDAY = new Date('2026-12-25T06:00:00.000Z');
// Wednesday 2026-12-23 IST -> +1 is Thu 2026-12-24, +2 is Fri 2026-12-25, +3 is Sat 2026-12-26
const WEDNESDAY = new Date('2026-12-23T06:00:00.000Z');

function makeCtx(overrides: Partial<ConversationContext> = {}): ConversationContext {
  return {
    id: 'conv_ci_1',
    tenantId: 't_ci',
    awb: 'DLVMOCK100001',
    brand: 'Bewakoof',
    reasonCode: 'CUSTOMER_NOT_REACHABLE',
    city: 'Mumbai',
    language: 'en',
    state: 'opening_sent',
    pendingAction: null,
    awaitingPinFix: null,
    optedOut: false,
    humanTakeover: false,
    ...overrides,
  };
}

describe('Conversational intelligence regression tests (screenshots + unseen multilingual)', () => {
  it('Screenshot 1: "I won\'t be home until six tomorrow" selects EVENING, never afternoon', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: "I won't be home until six tomorrow. Can the delivery person come after that?",
      tms,
      baseDate: FRIDAY,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_confirmation');
    expect(res.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: '2026-12-26', slot: 'evening' })
    );
    expect(res.reply.toLowerCase()).toContain('evening');
    expect(res.reply.toLowerCase()).not.toContain('afternoon');
  });

  it('asks AM/PM clarification on ambiguous bare clock time instead of guessing', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'Can you deliver tomorrow at 6?',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull();
    expect(res.reply).toMatch(/AM.*PM/i);
  });

  it('asks slot clarification when a valid date is given without any slot', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'Deliver tomorrow please',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull();
    expect(res.reply.toLowerCase()).toContain('morning, afternoon, or evening');
  });

  it('maps "after lunch" to afternoon slot cleanly', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'Please deliver tomorrow after lunch',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_confirmation');
    expect(res.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', slot: 'afternoon' })
    );
  });

  it('Screenshot 2: interprets short reply "27" after a proposed date as a date correction & rejects Sunday', async () => {
    const tms = new MockTmsClient();
    const afterFirst: ConversationContext = makeCtx({
      state: 'awaiting_confirmation',
      pendingAction: { action: 'reattempt', date: '2026-12-26', slot: 'evening' },
    });

    const res = await processCustomerTurn({
      ctx: afterFirst,
      text: '27',
      tms,
      baseDate: FRIDAY, // 2026-12-27 is Sunday!
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull(); // Outdated confirmation invalidated!
    expect(res.reply.toLowerCase()).toContain('sunday');
  });

  it('interprets "evening instead" and "the following day" using multi-turn memory', async () => {
    const tms = new MockTmsClient();
    const proposed: ConversationContext = makeCtx({
      state: 'awaiting_confirmation',
      pendingAction: { action: 'reattempt', date: '2026-12-24', slot: 'morning' },
    });

    const t2 = await processCustomerTurn({
      ctx: proposed,
      text: 'evening instead',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('awaiting_confirmation');
    expect(t2.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: '2026-12-24', slot: 'evening' })
    );

    const t3 = await processCustomerTurn({
      ctx: { ...proposed, state: t2.nextState, pendingAction: t2.pendingAction },
      text: 'the following day',
      tms,
      baseDate: WEDNESDAY,
      useWorkersAi: false,
    });
    expect(t3.pendingAction).toEqual(
      expect.objectContaining({ action: 'reattempt', date: addIstDays(WEDNESDAY, 1).dateStr, slot: 'evening' })
    );
  });

  it('Screenshot 2 multi-intent: "27 december evening and razole, 673637" preserves date validation AND address parts', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002' }),
      text: '27 december evening and razole, 673637',
      tms,
      baseDate: FRIDAY, // 2026-12-27 is Sunday
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.reply.toLowerCase()).toContain('sunday');
    expect(res.reply.toLowerCase()).toContain('landmark');
    expect(res.awaitingPinFix?.pincode).toBe('673637');
  });

  it('Screenshot 3: rejects gibberish address politely instead of repeating generic prompt', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002' }),
      text: '6-89,67898886566,gfhgffg,988789',
      tms,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull();
    expect(res.reply.toLowerCase()).toContain('does not look like a valid delivery address');
  });

  it('Screenshot 3: accepts non-residential campus address incrementally without demanding house/flat number', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002' }),
      text: 'rgukt iiit,ongole,523001',
      tms,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_info');
    expect(t1.reply).toContain('rgukt iiit');
    expect(t1.reply).toContain('523001');
    expect(t1.reply.toLowerCase()).toContain('main gate');
    expect(t1.reply.toLowerCase()).not.toContain('house/flat number');
    expect(t1.awaitingPinFix?.missingLandmarkOnly).toBe(true);

    // Follow-up landmark only completes the address & requests explicit confirmation!
    const t2 = await processCustomerTurn({
      ctx: makeCtx({
        reasonCode: 'ADDRESS_ISSUE',
        awb: 'DLVMOCK100002',
        state: t1.nextState,
        awaitingPinFix: t1.awaitingPinFix,
      }),
      text: 'near main gate',
      tms,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('awaiting_confirmation');
    expect(t2.pendingAction).toEqual(
      expect.objectContaining({
        action: 'address_update',
        landmark: 'main gate',
        pincode: '523001',
      })
    );
    expect(tms.writeLog.length).toBe(0); // Still awaiting confirmation!
  });

  it('rejects unserviceable pincode even for valid campus address', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002' }),
      text: 'IIT Madras Hostel, near Main Gate, 999999',
      tms,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull();
    expect(res.reply).toContain('999999');
  });

  it('supports targeted missing-landmark response in Hindi, Hinglish, and Tamil', async () => {
    const tms = new MockTmsClient();
    const hinglish = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002', language: 'hinglish' }),
      text: 'ABC College campus, pincode 560038',
      tms,
      useWorkersAi: false,
    });
    expect(hinglish.reply).toContain('landmark');
    expect(hinglish.reply).toContain('560038');

    const hi = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002', language: 'hi' }),
      text: 'सरकारी कॉलेज कैंपस, पिनकोड 226010',
      tms,
      useWorkersAi: false,
    });
    expect(hi.language).toBe('hi');
    expect(hi.reply).toContain('लैंडमार्क');

    const ta = await processCustomerTurn({
      ctx: makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002', language: 'ta' }),
      text: 'கல்லூரி விடுதி, பின்கோடு 600020',
      tms,
      useWorkersAi: false,
    });
    expect(ta.language).toBe('ta');
    expect(ta.reply).toContain('அடையாளம்');
  });
});
