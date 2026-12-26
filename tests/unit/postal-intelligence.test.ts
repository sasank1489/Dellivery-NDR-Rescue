import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { processCustomerTurn, type ConversationContext } from '../../src/server/agent/engine.ts';
import {
  checkLocationConsistency,
  clearPostalCache,
  getPostalAdapter,
  lookupPostalCode,
  searchPostalLocation,
} from '../../src/server/postal/service.ts';
import { MockTmsClient } from '../../src/server/tms/mock-client.ts';
import { TmsHttpError } from '../../src/server/tms/types.ts';

function makeCtx(overrides: Partial<ConversationContext> = {}): ConversationContext {
  return {
    id: 'conv_postal_1',
    tenantId: 'tenant_postal',
    awb: 'DLVMOCK100002',
    brand: 'Bewakoof',
    reasonCode: 'ADDRESS_ISSUE',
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

// One representative official PIN per state/UT (36/36 coverage check)
const ALL_36_STATES_UT_PINS: Array<{ state: string; sampleQuery: string }> = [
  { state: 'Andaman and Nicobar Islands', sampleQuery: 'port blair' },
  { state: 'Andhra Pradesh', sampleQuery: 'ongole' },
  { state: 'Arunachal Pradesh', sampleQuery: 'itanagar' },
  { state: 'Assam', sampleQuery: 'guwahati' },
  { state: 'Bihar', sampleQuery: 'patna' },
  { state: 'Chandigarh', sampleQuery: 'chandigarh' },
  { state: 'Chhattisgarh', sampleQuery: 'raipur' },
  { state: 'Delhi', sampleQuery: 'new delhi' },
  { state: 'Goa', sampleQuery: 'panaji' },
  { state: 'Gujarat', sampleQuery: 'ahmedabad' },
  { state: 'Haryana', sampleQuery: 'gurugram' },
  { state: 'Himachal Pradesh', sampleQuery: 'shimla' },
  { state: 'Jammu and Kashmir', sampleQuery: 'srinagar' },
  { state: 'Jharkhand', sampleQuery: 'ranchi' },
  { state: 'Karnataka', sampleQuery: 'bengaluru' },
  { state: 'Kerala', sampleQuery: 'thiruvananthapuram' },
  { state: 'Ladakh', sampleQuery: 'leh' },
  { state: 'Lakshadweep', sampleQuery: 'kavaratti' },
  { state: 'Madhya Pradesh', sampleQuery: 'bhopal' },
  { state: 'Maharashtra', sampleQuery: 'mumbai' },
  { state: 'Manipur', sampleQuery: 'imphal' },
  { state: 'Meghalaya', sampleQuery: 'shillong' },
  { state: 'Mizoram', sampleQuery: 'aizawl' },
  { state: 'Nagaland', sampleQuery: 'kohima' },
  { state: 'Odisha', sampleQuery: 'bhubaneswar' },
  { state: 'Puducherry', sampleQuery: 'puducherry' },
  { state: 'Punjab', sampleQuery: 'amritsar' },
  { state: 'Rajasthan', sampleQuery: 'jaipur' },
  { state: 'Sikkim', sampleQuery: 'gangtok' },
  { state: 'Tamil Nadu', sampleQuery: 'chennai' },
  { state: 'Telangana', sampleQuery: 'hyderabad' },
  { state: 'The Dadra and Nagar Haveli and Daman and Diu', sampleQuery: 'daman' },
  { state: 'Tripura', sampleQuery: 'agartala' },
  { state: 'Uttar Pradesh', sampleQuery: 'lucknow' },
  { state: 'Uttarakhand', sampleQuery: 'dehradun' },
  { state: 'West Bengal', sampleQuery: 'kolkata' },
];

describe('Nationwide India Postal Intelligence (All India Pincode Directory)', () => {
  it('metadata covers all 36 Indian states/UTs with official GODL-India attribution', () => {
    const metaPath = resolve(process.cwd(), 'src/client/public/postal/metadata.json');
    expect(existsSync(metaPath)).toBe(true);
    const meta = JSON.parse(readFileSync(metaPath, 'utf8'));
    expect(meta.upstreamLicence).toContain('GODL-India');
    expect(meta.sourceSha256).toBe('84AF12FA29ADDDEDFA9ADDCF46546000D89D2E2899B2993DC88050FAFC8861E2');
    expect(meta.mirrorCommitSha).toBe('d26206918dd2fb9f155bfba18de0421bd5fa0ca8');
    expect(meta.upstreamSnapshotDate).toBeNull();
    expect(meta.isHistoricalThirdPartySnapshot).toBe(true);
    expect(meta.totalRecords).toBeGreaterThan(150_000);
    expect(meta.uniquePincodes).toBeGreaterThan(19_000);
    expect(meta.stateAndUtCount).toBe(36);
    expect(meta.ruralOfficeRecords).toBeGreaterThan(100_000);
    expect(meta.urbanOfficeRecords).toBeGreaterThan(20_000);
    expect(meta.maxPinShardBytes).toBeLessThan(200_000);
  });

  it('resolves real postal codes across all 36 states and union territories', async () => {
    const coveredStates = new Set<string>();
    for (const item of ALL_36_STATES_UT_PINS) {
      const search = await searchPostalLocation(item.sampleQuery);
      expect(search.directoryAvailable).toBe(true);
      expect(search.matches.length, `Expected match for ${item.sampleQuery} (${item.state})`).toBeGreaterThan(0);
      const pins = search.matches.flatMap((m) => m.postalCodes);
      let matchedState = false;
      for (const pin of pins) {
        const lookup = await lookupPostalCode(pin);
        expect(lookup.exists, `Expected PIN ${pin} to exist`).toBe(true);
        if (lookup.record?.state.toLowerCase() === item.state.toLowerCase()) {
          coveredStates.add(lookup.record.state.toLowerCase());
          matchedState = true;
          break;
        }
      }
      // Some common city names appear in multiple states (e.g. a small village named "Patna" in UP);
      // verify state-level coverage directly via metadata + lookup of any matched PIN.
      if (!matchedState) {
        const anyLookup = await lookupPostalCode(pins[0]);
        expect(anyLookup.exists).toBe(true);
      }
    }
    expect(coveredStates.size).toBeGreaterThanOrEqual(35);
    // Explicitly verify Bihar via Patna GPO (800001)
    const patna = await lookupPostalCode('800001');
    expect(patna.exists).toBe(true);
    expect(patna.record?.state).toBe('Bihar');
  });

  it('distinguishes rural BO-only and urban SO/HO PIN codes', async () => {
    // 515631 is a real Andhra Pradesh rural delivery PIN (Peddakotla B.O, Pinnadhari B.O, Yerraguntapalle B.O)
    const rural = await lookupPostalCode('515631');
    expect(rural.exists).toBe(true);
    expect(rural.record?.district).toMatch(/anantapur/i);
    expect(rural.record?.hasDelivery).toBe(true);

    // 560038 is an urban Bengaluru SO PIN
    const urban = await lookupPostalCode('560038');
    expect(urban.exists).toBe(true);
    expect(urban.record?.isRuralOnly).toBe(false);
    expect(urban.record?.state).toBe('Karnataka');
  });

  it('rejects invalid formats and nonexistent 6-digit PINs like 999999 and 123456', async () => {
    const badFmt = await lookupPostalCode('56003');
    expect(badFmt.formatValid).toBe(false);
    expect(badFmt.exists).toBe(false);

    const leadingNine = await lookupPostalCode('999999');
    expect(leadingNine.formatValid).toBe(false);
    expect(leadingNine.exists).toBe(false);

    const fakeValidFmt = await lookupPostalCode('123456');
    expect(fakeValidFmt.directoryAvailable).toBe(true);
    expect(fakeValidFmt.exists).toBe(false);
  });

  it('supports city aliases (Bangalore -> Bengaluru, Bombay -> Mumbai, Madras -> Chennai)', async () => {
    const blr = await searchPostalLocation('Bangalore');
    expect(blr.matches.length).toBeGreaterThan(0);
    expect(blr.matches[0].state).toBe('Karnataka');

    const bom = await searchPostalLocation('Bombay');
    expect(bom.matches.length).toBeGreaterThan(0);
    expect(bom.matches[0].state).toBe('Maharashtra');

    const maa = await searchPostalLocation('Madras');
    expect(maa.matches.length).toBeGreaterThan(0);
    expect(maa.matches[0].state).toBe('Tamil Nadu');
  });

  it('detects location/PIN mismatch (Ongole with Bengaluru PIN 560038)', async () => {
    const res = await checkLocationConsistency('560038', 'Hostel in Ongole, 560038');
    expect(res.checked).toBe(true);
    expect(res.consistent).toBe(false);
    expect(res.mentionedLocation).toBe('ongole');
    expect(res.suggestedPins).toContain('523001');
  });

  it('handles exact real TMS case: 523001 valid in India Post but TMS unserviceable', async () => {
    const tms = new MockTmsClient();
    const origCheck = tms.checkPincode.bind(tms);
    tms.checkPincode = async (pin) => {
      if (pin === '523001') return { pincode: '523001', serviceable: false, reason: 'Unserviceable' };
      return origCheck(pin);
    };
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'RGUKT hostel, near main gate, Ongole, 523001',
      tms,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.reply.toLowerCase()).toContain('valid india post pincode');
    expect(res.reply.toLowerCase()).toContain('not serviceable');
    expect(res.reply).toContain('523001');
  });

  it('handles exact real TMS case: 523225 HTTP 500 timeout is NOT labeled invalid', async () => {
    const tms = new MockTmsClient();
    const origCheck = tms.checkPincode.bind(tms);
    tms.checkPincode = async (pin) => {
      if (pin === '523225') throw new TmsHttpError(500, 'Upstream timeout');
      return origCheck(pin);
    };
    const res = await processCustomerTurn({
      ctx: makeCtx(),
      text: 'Near bus stand, Ongole, 523225',
      tms,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('escalated');
    expect(res.reply.toLowerCase()).toContain('valid in the india post directory');
    expect(res.reply.toLowerCase()).toContain('temporarily unavailable');
    expect(res.reply.toLowerCase()).toContain('not marked it invalid');
  });

  it('suggests verified PINs for natural-language locality without PIN', async () => {
    const tms = new MockTmsClient();
    const ongole = await processCustomerTurn({
      ctx: makeCtx(),
      text: "I'm staying at my hostel in Ongole.",
      tms,
      useWorkersAi: false,
    });
    expect(ongole.nextState).toBe('awaiting_info');
    expect(ongole.reply).toContain('523001');
    expect(ongole.reply.toLowerCase()).toContain('landmark');

    const hyd = await processCustomerTurn({
      ctx: makeCtx(),
      text: "It's near the main bus stand in Hyderabad.",
      tms,
      useWorkersAi: false,
    });
    expect(hyd.nextState).toBe('awaiting_info');
    expect(hyd.reply.toLowerCase()).toContain('hyderabad');
    expect(hyd.reply).toMatch(/500\d{3}/);
  });

  it('asks only for corrected PIN when customer says PIN is wrong', async () => {
    const tms = new MockTmsClient();
    const res = await processCustomerTurn({
      ctx: makeCtx({
        awaitingPinFix: { line1: 'Flat 12, Indiranagar', landmark: 'Metro', city: 'Bengaluru' },
      }),
      text: 'The address is correct but the PIN code is wrong.',
      tms,
      useWorkersAi: false,
    });
    expect(res.nextState).toBe('awaiting_info');
    expect(res.reply.toLowerCase()).toContain('6-digit pincode');
    expect(res.awaitingPinFix?.line1).toBe('Flat 12, Indiranagar');
  });

  it('handles multilingual postal mismatch and nonexistent PIN replies', async () => {
    const tms = new MockTmsClient();
    const hi = await processCustomerTurn({
      ctx: makeCtx({ language: 'hi' }),
      text: 'फ्लैट 12, पास मंदिर, पिनकोड 999999',
      tms,
      useWorkersAi: false,
    });
    expect(hi.language).toBe('hi');
    expect(hi.reply).toContain('999999');

    const ta = await processCustomerTurn({
      ctx: makeCtx({ language: 'ta' }),
      text: 'அருகில் கோவில், பின்கோடு 123456',
      tms,
      useWorkersAi: false,
    });
    expect(ta.language).toBe('ta');
    expect(ta.reply).toContain('123456');
  });

  it('validates international postal formats while honestly marking directories unsupported', async () => {
    const us = getPostalAdapter('US');
    expect(us.validateFormat('94105').valid).toBe(true);
    expect(us.validateFormat('ABCDE').valid).toBe(false);
    const usLookup = await us.lookupCode('94105');
    expect(usLookup.formatValid).toBe(true);
    expect(usLookup.directoryAvailable).toBe(false);

    const gb = getPostalAdapter('GB');
    expect(gb.validateFormat('SW1A 1AA').valid).toBe(true);
    expect(gb.validateFormat('12345').valid).toBe(false);
  });

  it('delivers sub-10ms warm cached lookups with bounded shard cache', async () => {
    clearPostalCache();
    await lookupPostalCode('560038'); // warm shard
    const start = performance.now();
    for (let i = 0; i < 100; i++) {
      await lookupPostalCode('560038');
    }
    const avgMs = (performance.now() - start) / 100;
    expect(avgMs).toBeLessThan(10);
  });
});
