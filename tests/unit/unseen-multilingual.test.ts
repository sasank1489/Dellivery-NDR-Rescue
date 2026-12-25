import { describe, expect, it } from 'vitest';
import { addIstDays } from '../../src/shared/dates.ts';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';

// Wednesday 2026-12-23 IST
const BASE_DATE = new Date('2026-12-23T06:00:00.000Z');

function ctx(overrides: Partial<ConversationContext> = {}): ConversationContext {
  return {
    id: 'unseen_conv',
    tenantId: 't_unseen',
    awb: 'DLVMOCK100001',
    brand: 'boAt',
    reasonCode: 'CUSTOMER_NOT_REACHABLE',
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

describe('Unseen multilingual generalization tests', () => {
  it('switches language mid-conversation from English to Hinglish and completes reattempt', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx({ language: 'en' }),
      text: 'Bhaiya kal dopahar ko bhej dena please',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.language).toBe('hinglish');
    expect(t1.nextState).toBe('awaiting_confirmation');

    const t2 = await processCustomerTurn({
      ctx: ctx({ language: t1.language, state: t1.nextState, pendingAction: t1.pendingAction }),
      text: 'Haan theek hai',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('resolved_rescued');
    const ship = await tms.getShipment('DLVMOCK100001');
    expect(ship?.reattempt_date).toBe(addIstDays(BASE_DATE, 1).dateStr);
    expect(ship?.reattempt_slot).toBe('afternoon');
  });

  it('rejects customer declining confirmation (confirm_no) without mutating TMS', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx(),
      text: 'Deliver tomorrow morning please',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_confirmation');

    const t2 = await processCustomerTurn({
      ctx: ctx({ state: t1.nextState, pendingAction: t1.pendingAction }),
      text: 'No, wrong slot',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('awaiting_info');
    expect(t2.pendingAction).toBeNull();
    expect(tms.writeLog.length).toBe(0);
  });

  it('rejects out-of-range delivery dates ("in 6 days")', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx(),
      text: 'Please deliver in 6 days morning',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_info');
    expect(tms.writeLog.length).toBe(0);
  });

  it('handles unseen Hindi Devanagari prepaid conversion request', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx({ awb: 'DLVMOCK100003', reasonCode: 'COD_NOT_READY', language: 'hi' }),
      text: 'मुझे यूपीआई से पेमेंट करना है, पेमेंट लिंक भेज दीजिए।',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.language).toBe('hi');
    expect(t1.nextState).toBe('awaiting_confirmation');

    const t2 = await processCustomerTurn({
      ctx: ctx({
        awb: 'DLVMOCK100003',
        reasonCode: 'COD_NOT_READY',
        language: t1.language,
        state: t1.nextState,
        pendingAction: t1.pendingAction,
      }),
      text: 'हाँ, सही है',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('resolved_rescued');
    const ship = await tms.getShipment('DLVMOCK100003');
    expect(ship?.payment_mode).toBe('PREPAID');
  });

  it('handles unseen Tamil Devanagari-free refusal & cancellation confirmation', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx({ awb: 'DLVMOCK100005', reasonCode: 'CUSTOMER_REFUSED', language: 'ta' }),
      text: 'எனக்கு இந்த ஆர்டர் இனி வேண்டாம், திருப்பி அனுப்புங்கள்',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.language).toBe('ta');
    expect(t1.nextState).toBe('awaiting_confirmation');

    const t2 = await processCustomerTurn({
      ctx: ctx({
        awb: 'DLVMOCK100005',
        reasonCode: 'CUSTOMER_REFUSED',
        language: t1.language,
        state: t1.nextState,
        pendingAction: t1.pendingAction,
      }),
      text: 'சரி',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t2.nextState).toBe('resolved_rto');
    const ship = await tms.getShipment('DLVMOCK100005');
    expect(ship?.status).toBe('rto_initiated');
  });

  it('handles unseen English explicit ISO date request inside valid window', async () => {
    const tms = new MockTmsClient();
    const target = addIstDays(BASE_DATE, 3).dateStr;
    const t1 = await processCustomerTurn({
      ctx: ctx(),
      text: `Please come on ${target} in the afternoon`,
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('awaiting_confirmation');
    expect(t1.reply).toContain(target);
  });

  it('handles unseen STOP phrase in Hindi/Tamil and blocks subsequent messages', async () => {
    const tms = new MockTmsClient();
    const t1 = await processCustomerTurn({
      ctx: ctx({ language: 'ta' }),
      text: 'நிறுத்து',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t1.nextState).toBe('opted_out');
    const ship = await tms.getShipment('DLVMOCK100001');
    expect(ship?.opted_out).toBe(true);

    const t2 = await processCustomerTurn({
      ctx: ctx({ language: 'ta', state: 'opted_out', optedOut: true }),
      text: 'வணக்கம்',
      tms,
      baseDate: BASE_DATE,
      useWorkersAi: false,
    });
    expect(t2.reply).toBe('');
  });
});
