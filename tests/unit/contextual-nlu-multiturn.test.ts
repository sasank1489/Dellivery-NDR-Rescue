import { describe, expect, it } from 'vitest';
import {
  buildRedactedAiContext,
  parseStructuredExtractionJson,
} from '../../src/server/agent/ai-client.ts';
import {
  processCustomerTurn,
  type ConversationContext,
  type PinFixDraft,
} from '../../src/server/agent/engine.ts';
import type { Env } from '../../src/server/env.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';

// Saturday 2026-12-26 IST -> valid dates: 2026-12-26 (Sat), 2026-12-28 (Mon), 2026-12-29 (Tue)
// Sunday 2026-12-27 IST is INVALID.
const SATURDAY = new Date('2026-12-26T05:00:00.000Z');
// Wednesday 2026-12-23 IST -> valid dates: 2026-12-23, 2026-12-24, 2026-12-25, 2026-12-26
const WEDNESDAY = new Date('2026-12-23T05:00:00.000Z');

function makeCtx(overrides: Partial<ConversationContext> = {}): ConversationContext {
  return {
    id: 'conv_ctx_nlu',
    tenantId: 'tenant_ctx',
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

function advance(
  ctx: ConversationContext,
  res: Awaited<ReturnType<typeof processCustomerTurn>>
): ConversationContext {
  return {
    ...ctx,
    language: res.language,
    state: res.nextState,
    pendingAction: res.pendingAction,
    awaitingPinFix: res.awaitingPinFix,
    optedOut: res.nextState === 'opted_out',
  };
}

function makeMockAiEnv(
  aiReply: string,
  onPrompt?: (messagesJson: string) => void,
  dailyCount = 0
): Env {
  const mockDb = {
    prepare: () => ({
      bind: () => ({
        first: async () => ({ cnt: dailyCount }),
        run: async () => ({ success: true }),
      }),
    }),
  } as unknown as D1Database;
  return {
    DB: mockDb,
    AI_ENABLED: 'true',
    AI_DAILY_REQUEST_LIMIT: '500',
    AI: {
      run: async (_model: string, input: Record<string, unknown>) => {
        onPrompt?.(JSON.stringify(input.messages));
        return { response: aiReply };
      },
    },
  };
}

describe('Contextual NLU & Multi-turn Conversations (32 independent scenarios)', () => {
  // 1-4: Exact reported production failures
  it('Scenario 01 [EN]: Sunday rejected -> "29 is good" -> "am" -> "Yes, correct" executes reattempt', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'sunday delivery please', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t1.reply).toContain('2026-12-26');
    expect(t1.reply).toContain('2026-12-28');
    expect(t1.reply).toContain('2026-12-29');
    expect(t1.awaitingPinFix?.offeredDates).toEqual(['2026-12-26', '2026-12-28', '2026-12-29']);

    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: '29 is good', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_info');
    expect(t2.awaitingPinFix?.draftDate).toBe('2026-12-29');
    expect(t2.awaitingPinFix?.awaitingSlot).toBe(true);
    expect(t2.reply.toLowerCase()).toContain('morning, afternoon, or evening');

    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'am', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t3.nextState).toBe('awaiting_confirmation');
    expect(t3.pendingAction).toEqual(expect.objectContaining({ action: 'reattempt', date: '2026-12-29', slot: 'morning' }));
    expect(tms.writeLog.length).toBe(0);

    ctx = advance(ctx, t3);
    const t4 = await processCustomerTurn({ ctx, text: 'Yes, correct', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t4.nextState).toBe('resolved_rescued');
    expect(t4.actionSucceeded).toBe(true);
    expect(tms.writeLog.length).toBe(1);
  });

  it('Scenario 02 [EN]: uppercase "AM" after slot prompt maps to morning', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'deliver on 29 dec', tms, baseDate: SATURDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'AM', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_confirmation');
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-29', slot: 'morning' }));
  });

  it('Scenario 03 [EN]: bare "pm" asks afternoon vs evening instead of guessing', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: '28 dec works', tms, baseDate: SATURDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'pm', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_info');
    expect(t2.reply.toLowerCase()).toContain('afternoon');
    expect(t2.reply.toLowerCase()).toContain('evening');
    expect(t2.awaitingPinFix?.draftDate).toBe('2026-12-28');

    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'evening', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t3.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-28', slot: 'evening' }));
  });

  it('Scenario 04 [EN]: "28 works fine" after invalid future date selects 2026-12-28', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'in 10 days', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t1.awaitingPinFix?.offeredDates).toEqual(['2026-12-26', '2026-12-28', '2026-12-29']);
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: '28 works fine', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.awaitingPinFix?.draftDate).toBe('2026-12-28');
    expect(t2.awaitingPinFix?.awaitingSlot).toBe(true);
  });

  // 5-10: English multi-turn informal, typos, corrections, negation
  it('Scenario 05 [EN]: "tommorow mrng" typo -> change to "evng instead" -> confirm', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'tommorow mrng', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'morning' }));
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'evng instead', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'evening' }));
    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'ok confirm', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t3.nextState).toBe('resolved_rescued');
  });

  it('Scenario 06 [EN]: "at 7" triggers AM/PM clarification -> "a.m." resolves to morning', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'deliver tomorrow at 7', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.awaitingPinFix?.awaitingAmPm).toBe(true);
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'a.m.', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'morning' }));
  });

  it('Scenario 07 [EN]: "at 6" -> "PM" resolves to evening using persisted hour', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'deliver tomorrow at 6', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.awaitingPinFix?.mentionedHour).toBe(6);
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'PM', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'evening' }));
  });

  it('Scenario 08 [EN]: "no" cancels pending confirmation cleanly without TMS write', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: 'tomorrow evening', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'no', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_info');
    expect(t2.pendingAction).toBeNull();
    expect(tms.writeLog.length).toBe(0);
  });

  it('Scenario 09 [EN]: "in the am" after asking slot maps to morning', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: '29 dec', tms, baseDate: SATURDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'in the am', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-29', slot: 'morning' }));
  });

  it('Scenario 10 [EN]: ambiguous reply while awaiting slot asks slot again instead of generic menu', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx();
    const t1 = await processCustomerTurn({ ctx, text: '29 dec', tms, baseDate: SATURDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'hmm let me check', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.reply.toLowerCase()).toContain('2026-12-29');
    expect(t2.reply.toLowerCase()).toContain('morning, afternoon, or evening');
    expect(t2.awaitingPinFix?.awaitingSlot).toBe(true);
  });

  // 11-16: Hinglish multi-turn conversations
  it('Scenario 11 [Hinglish]: Sunday rejected -> "29 ko bhej do" -> "subah" -> "haan sahi hai"', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hinglish' });
    const t1 = await processCustomerTurn({ ctx, text: 'sunday ko bhejo', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t1.language).toBe('hinglish');
    expect(t1.awaitingPinFix?.offeredDates).toContain('2026-12-29');

    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: '29 ko bhej do', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.awaitingPinFix?.draftDate).toBe('2026-12-29');
    expect(t2.reply.toLowerCase()).toContain('subah');

    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'subah', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t3.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-29', slot: 'morning' }));

    ctx = advance(ctx, t3);
    const t4 = await processCustomerTurn({ ctx, text: 'haan sahi hai', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t4.nextState).toBe('resolved_rescued');
  });

  it('Scenario 12 [Hinglish]: "kal" -> "am" -> "ok"', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hinglish' });
    const t1 = await processCustomerTurn({ ctx, text: 'kal deliver kar do', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'am', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'morning' }));
  });

  it('Scenario 13 [Hinglish]: "parso dopahar" -> correction "shaam" -> confirm', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hinglish' });
    const t1 = await processCustomerTurn({ ctx, text: 'parso dopahar', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-25', slot: 'afternoon' }));
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'shaam', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-25', slot: 'evening' }));
    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'theek hai', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t3.nextState).toBe('resolved_rescued');
  });

  it('Scenario 14 [Hinglish]: "address galat hai" incremental collection + confirm', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ reasonCode: 'ADDRESS_ISSUE', awb: 'DLVMOCK100002', language: 'hinglish' });
    const t1 = await processCustomerTurn({ ctx, text: 'Flat 204 Green Park, pincode 560038', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.awaitingPinFix?.missingLandmarkOnly).toBe(true);
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'Metro gate ke paas', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_confirmation');
    expect(t2.pendingAction).toEqual(expect.objectContaining({ action: 'address_update', pincode: '560038' }));
    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'haan sahi hai', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t3.nextState).toBe('resolved_rescued');
  });

  it('Scenario 15 [Hinglish]: "pm" asks dopahar vs shaam in Hinglish', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hinglish' });
    const t1 = await processCustomerTurn({ ctx, text: 'kal bhej do', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'pm', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.reply.toLowerCase()).toContain('dopahar');
    expect(t2.reply.toLowerCase()).toContain('shaam');
  });

  it('Scenario 16 [Hinglish]: "UPI link bhej do" + confirm switches COD to prepaid', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ reasonCode: 'COD_NOT_READY', language: 'hinglish' });
    const t1 = await processCustomerTurn({ ctx, text: 'UPI link bhej do', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.nextState).toBe('awaiting_confirmation');
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'haan', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('resolved_rescued');
    expect(t2.actionExecuted).toBe('prepaid');
  });

  // 17-21: Hindi multi-turn conversations
  it('Scenario 17 [HI]: Sunday rejected -> "29 ठीक है" -> "सुबह" -> "हाँ, सही है"', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hi' });
    const t1 = await processCustomerTurn({ ctx, text: 'रविवार को भेज दीजिए', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t1.language).toBe('hi');
    expect(t1.awaitingPinFix?.offeredDates).toContain('2026-12-29');

    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: '29 ठीक है', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.awaitingPinFix?.draftDate).toBe('2026-12-29');
    expect(t2.reply).toContain('सुबह');

    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'सुबह', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t3.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-29', slot: 'morning' }));

    ctx = advance(ctx, t3);
    const t4 = await processCustomerTurn({ ctx, text: 'हाँ, सही है', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t4.nextState).toBe('resolved_rescued');
  });

  it('Scenario 18 [HI]: "कल" -> code-switched "AM" -> confirm', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hi' });
    const t1 = await processCustomerTurn({ ctx, text: 'कल डिलीवरी चाहिए', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'AM', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'morning' }));
  });

  it('Scenario 19 [HI]: "परसों" -> "दोपहर" -> "नहीं" cancels', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hi' });
    const t1 = await processCustomerTurn({ ctx, text: 'परसों दोपहर', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-25', slot: 'afternoon' }));
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'नहीं', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_info');
    expect(t2.pendingAction).toBeNull();
  });

  it('Scenario 20 [HI]: "pm" asks दोपहर vs शाम in Hindi', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hi' });
    const t1 = await processCustomerTurn({ ctx, text: 'कल चाहिए', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'pm', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.reply).toContain('दोपहर');
    expect(t2.reply).toContain('शाम');
  });

  it('Scenario 21 [HI]: RTO request asks confirmation before mutating', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'hi' });
    const t1 = await processCustomerTurn({ ctx, text: 'मुझे नहीं चाहिए, वापस ले जाइए', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.nextState).toBe('awaiting_confirmation');
    expect(tms.writeLog.length).toBe(0);
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'हाँ, सही है', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('resolved_rto');
  });

  // 22-26: Tamil multi-turn conversations
  it('Scenario 22 [TA]: Sunday rejected -> "29 சரி" -> "காலை" -> "ஆம், சரி"', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'ta' });
    const t1 = await processCustomerTurn({ ctx, text: 'ஞாயிற்றுக்கிழமை அனுப்பவும்', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t1.language).toBe('ta');
    expect(t1.awaitingPinFix?.offeredDates).toContain('2026-12-29');

    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: '29 சரி', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t2.awaitingPinFix?.draftDate).toBe('2026-12-29');
    expect(t2.reply).toContain('காலை');

    ctx = advance(ctx, t2);
    const t3 = await processCustomerTurn({ ctx, text: 'காலை', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t3.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-29', slot: 'morning' }));

    ctx = advance(ctx, t3);
    const t4 = await processCustomerTurn({ ctx, text: 'ஆம், சரி', tms, baseDate: SATURDAY, useWorkersAi: false });
    expect(t4.nextState).toBe('resolved_rescued');
  });

  it('Scenario 23 [TA]: "நாளை" -> code-switched "am" -> confirm', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'ta' });
    const t1 = await processCustomerTurn({ ctx, text: 'நாளை அனுப்பவும்', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'am', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.pendingAction).toEqual(expect.objectContaining({ date: '2026-12-24', slot: 'morning' }));
  });

  it('Scenario 24 [TA]: "pm" asks மதியம் vs மாலை in Tamil', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'ta' });
    const t1 = await processCustomerTurn({ ctx, text: 'நாளை', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'pm', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.reply).toContain('மதியம்');
    expect(t2.reply).toContain('மாலை');
  });

  it('Scenario 25 [TA]: STOP opts out immediately preserving Tamil', async () => {
    const tms = new MockTmsClient();
    const ctx = makeCtx({ language: 'ta' });
    const t1 = await processCustomerTurn({ ctx, text: 'STOP', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t1.nextState).toBe('opted_out');
    expect(t1.language).toBe('ta');
  });

  it('Scenario 26 [TA]: "இல்லை" cancels pending reattempt', async () => {
    const tms = new MockTmsClient();
    let ctx = makeCtx({ language: 'ta' });
    const t1 = await processCustomerTurn({ ctx, text: 'நாளை மாலை', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    ctx = advance(ctx, t1);
    const t2 = await processCustomerTurn({ ctx, text: 'இல்லை', tms, baseDate: WEDNESDAY, useWorkersAi: false });
    expect(t2.nextState).toBe('awaiting_info');
    expect(t2.pendingAction).toBeNull();
  });

  // 27-32: Context-aware Workers AI structured extraction & guardrails
  it('Scenario 27 [AI Context]: informal "last one works" resolves via AI with redacted context', async () => {
    const tms = new MockTmsClient();
    let captured = '';
    const env = makeMockAiEnv(
      JSON.stringify({ intent: 'reattempt', date: '2026-12-29', correction: true }),
      (p) => { captured = p; }
    );
    const draft: PinFixDraft = {
      line1: '',
      landmark: '',
      city: 'Mumbai',
      offeredDates: ['2026-12-26', '2026-12-28', '2026-12-29'],
      lastAgentQuestion: 'Available dates: 2026-12-26, 2026-12-28, 2026-12-29. Call 9876543210 if needed.',
      awaitingDateOrSlot: true,
    };
    const res = await processCustomerTurn({
      ctx: makeCtx({ state: 'awaiting_info', awaitingPinFix: draft }),
      text: 'the last option works for me',
      tms,
      env,
      baseDate: SATURDAY,
      useWorkersAi: true,
    });
    expect(captured).toContain('OfferedDates: 2026-12-26, 2026-12-28, 2026-12-29');
    expect(captured).not.toContain('9876543210'); // PII redacted even in prev agent question!
    expect(res.usedAi).toBe(true);
    expect(res.awaitingPinFix?.draftDate).toBe('2026-12-29');
  });

  it('Scenario 28 [AI Safety]: AI returning Sunday date is STILL rejected deterministically', async () => {
    const tms = new MockTmsClient();
    const env = makeMockAiEnv(JSON.stringify({ intent: 'reattempt', date: '2026-12-27', slot: 'morning' }));
    const res = await processCustomerTurn({
      ctx: makeCtx({ state: 'awaiting_info' }),
      text: 'day after works best',
      tms,
      env,
      baseDate: SATURDAY,
      useWorkersAi: true,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.pendingAction).toBeNull();
    expect(res.reply.toLowerCase()).toContain('sunday');
    expect(tms.writeLog.length).toBe(0);
  });

  it('Scenario 29 [AI Safety]: AI returning confirmation=true CANNOT trigger TMS write when no pendingAction exists', async () => {
    const tms = new MockTmsClient();
    const env = makeMockAiEnv(JSON.stringify({ intent: 'confirm_yes', confirmation: true }));
    const res = await processCustomerTurn({
      ctx: makeCtx({ state: 'awaiting_info', pendingAction: null }),
      text: 'sounds great',
      tms,
      env,
      baseDate: SATURDAY,
      useWorkersAi: true,
    });
    expect(tms.writeLog.length).toBe(0);
    expect(res.nextState).toBe('awaiting_info');
  });

  it('Scenario 30 [AI Quota]: daily limit exhausted falls back gracefully without crashing', async () => {
    const tms = new MockTmsClient();
    const env = makeMockAiEnv(JSON.stringify({ intent: 'reattempt', slot: 'morning' }), undefined, 500);
    const res = await processCustomerTurn({
      ctx: makeCtx({
        state: 'awaiting_info',
        awaitingPinFix: { line1: '', landmark: '', city: 'Mumbai', draftDate: '2026-12-29', awaitingSlot: true },
      }),
      text: 'earliest convenience',
      tms,
      env,
      baseDate: SATURDAY,
      useWorkersAi: true,
    });
    expect(res.usedAi).toBe(false);
    expect(res.nextState).toBe('awaiting_info');
    expect(res.reply).toContain('2026-12-29'); // Targeted clarification preserved!
  });

  it('Scenario 31 [Parser]: parseStructuredExtractionJson strictly strips invalid fields & reasoning blocks', () => {
    const raw = '<think>ignore me</think>```json\n{"intent":"reattempt","dayNumber":29,"slot":"MORNING","confirmation":true,"hack":"rm -rf"}\n```';
    const parsed = parseStructuredExtractionJson(raw);
    expect(parsed).toEqual({
      intent: 'reattempt',
      dayNumber: 29,
      slot: 'morning',
      confirmation: true,
    });
  });

  it('Scenario 32 [Context]: buildRedactedAiContext never exposes raw address text or phone numbers', () => {
    const summary = buildRedactedAiContext({
      state: 'awaiting_info',
      lastAgentQuestion: 'Please reach 9988776655 for Flat 42, MG Road 560038',
      offeredDates: ['2026-12-26', '2026-12-28', '2026-12-29'],
      offeredSlots: ['morning', 'afternoon', 'evening'],
      collectedAddress: { hasLine1: true, hasLandmark: false, hasPincode: true },
      missingFields: ['landmark'],
      awaitingConfirmation: false,
    });
    expect(summary).not.toContain('9988776655');
    expect(summary).not.toContain('560038');
    expect(summary).toContain('OfferedDates: 2026-12-26, 2026-12-28, 2026-12-29');
    expect(summary).toContain('MissingFields: landmark');
  });
});
