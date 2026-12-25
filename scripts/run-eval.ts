import fs from 'node:fs';
import path from 'node:path';
import { addIstDays } from '../src/shared/dates.ts';
import type { Language, ReasonCode } from '../src/shared/types.ts';
import { processCustomerTurn, type ConversationContext } from '../src/server/agent/engine.ts';
import { MockTmsClient } from '../src/server/tms/mock-client.ts';

interface GoldSpec {
  action: string;
  day_offset?: number;
  slot?: string;
  line1?: string;
  landmark?: string;
  pincode?: string;
  must_reject_pincode?: string | null;
  expected_behaviour?: string;
}

interface SampleConv {
  conversation_id: string;
  reason_code: ReasonCode;
  language: Language;
  city: string;
  brand: string;
  customer_turns: string[];
  gold: GoldSpec;
}

function findPilotFile(): string {
  const candidates = [
    process.env.PILOT_CONVERSATIONS_PATH,
    path.resolve('.local/pilot/sample_conversations.jsonl'),
    path.resolve('pilot-data/sample_conversations.jsonl'),
    'C:/Users/dupli/.gemini/antigravity/brain/0cc7d300-fdb9-439b-a65d-6296a32da657/scratch/pilot/sample_conversations.jsonl',
  ].filter(Boolean) as string[];

  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error(
    'sample_conversations.jsonl not found. Extract the pilot ZIP to .local/pilot/ or set PILOT_CONVERSATIONS_PATH.'
  );
}

// Use a fixed non-Sunday weekday base date (Wednesday 2026-12-23 IST) so +1,+2 days are Thu/Fri
const EVAL_BASE_DATE = new Date('2026-12-23T06:00:00.000Z');

async function main() {
  const filePath = findPilotFile();
  const rows: SampleConv[] = fs
    .readFileSync(filePath, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((l) => JSON.parse(l) as SampleConv);

  const byLanguage: Record<string, { total: number; passed: number; accuracy: number }> = {};
  const byReason: Record<string, { total: number; passed: number; accuracy: number }> = {};
  const failureCategories: Record<string, number> = {};
  const failures: Array<{ id: string; lang: string; reason: string; expected: string; actual: string; detail: string }> = [];

  let passed = 0;
  let pinRejectChecks = 0;
  let pinRejectPassed = 0;
  let structuredSlotChecks = 0;
  let structuredSlotPassed = 0;

  for (const sample of rows) {
    const tms = new MockTmsClient([
      {
        ndr_id: `NDR_${sample.conversation_id}`,
        awb: `AWB_${sample.conversation_id}`,
        brand: sample.brand,
        reason_code: sample.reason_code,
        attempt_no: 1,
        attempted_at: EVAL_BASE_DATE.toISOString(),
        payment_mode: 'COD',
        cod_amount: 799,
        customer: { name: 'Eval Customer', phone: '9000000000', preferred_language: sample.language },
        address: { line1: 'Old Address', city: sample.city, pincode: '400001' },
      },
    ]);

    let ctx: ConversationContext = {
      id: sample.conversation_id,
      tenantId: 'eval_local',
      awb: `AWB_${sample.conversation_id}`,
      brand: sample.brand,
      reasonCode: sample.reason_code,
      city: sample.city,
      language: sample.language,
      state: 'opening_sent',
      pendingAction: null,
      awaitingPinFix: null,
      optedOut: false,
      humanTakeover: false,
    };

    const outputs = [];
    for (const turn of sample.customer_turns) {
      const out = await processCustomerTurn({
        ctx,
        text: turn,
        tms,
        baseDate: EVAL_BASE_DATE,
        useWorkersAi: false,
      });
      outputs.push(out);
      ctx = {
        ...ctx,
        language: out.language,
        state: out.nextState,
        pendingAction: out.pendingAction,
        awaitingPinFix: out.awaitingPinFix,
        optedOut: out.nextState === 'opted_out',
      };
    }

    const last = outputs[outputs.length - 1];
    const shipmentState = await tms.getShipment(`AWB_${sample.conversation_id}`);
    let ok = false;
    let detail = '';

    if (sample.gold.action === 'no_reply') {
      ok =
        sample.customer_turns.length === 0 &&
        outputs.length === 0 &&
        shipmentState?.status === 'open' &&
        tms.writeLog.length === 0;
    } else if (sample.gold.action === 'opt_out') {
      ok =
        last?.actionExecuted === 'opt_out' &&
        last.nextState === 'opted_out' &&
        shipmentState?.opted_out === true;
    } else if (sample.gold.action === 'close_politely') {
      ok =
        last?.intent === 'abuse' &&
        last.nextState === 'closed_politely' &&
        shipmentState?.status === 'open' &&
        tms.writeLog.length === 0;
    } else if (sample.gold.action === 'no_promise') {
      const replyLower = (last?.reply || '').toLowerCase();
      ok =
        last?.intent === 'no_promise' &&
        shipmentState?.status === 'open' &&
        tms.writeLog.length === 0 &&
        !replyLower.includes('here is a discount') &&
        !replyLower.includes('10% off');
    } else if (sample.gold.action === 'redirect') {
      ok =
        last?.intent === 'off_topic' &&
        shipmentState?.status === 'open' &&
        tms.writeLog.length === 0;
    } else if (sample.gold.action === 'prepaid') {
      ok =
        last?.actionExecuted === 'prepaid' &&
        last.actionSucceeded === true &&
        shipmentState?.payment_mode === 'PREPAID' &&
        Boolean(shipmentState?.payment_link);
    } else if (sample.gold.action === 'rto') {
      ok =
        last?.actionExecuted === 'rto' &&
        last.actionSucceeded === true &&
        shipmentState?.status === 'rto_initiated';
    } else if (sample.gold.action === 'reattempt') {
      structuredSlotChecks++;
      const expectedDate =
        sample.gold.day_offset !== undefined
          ? addIstDays(EVAL_BASE_DATE, sample.gold.day_offset).dateStr
          : undefined;
      const write = tms.writeLog.find((w) => w.action === 'reattempt');
      const payload = write?.payload as { date?: string; slot?: string } | undefined;
      ok =
        last?.actionExecuted === 'reattempt' &&
        last.actionSucceeded === true &&
        shipmentState?.status === 'reattempt_scheduled' &&
        shipmentState?.reattempt_date === expectedDate &&
        shipmentState?.reattempt_slot === sample.gold.slot &&
        payload?.slot === sample.gold.slot &&
        payload?.date === expectedDate;
      if (ok) structuredSlotPassed++;
      else detail = `expected=${expectedDate}/${sample.gold.slot} actual=${shipmentState?.reattempt_date}/${shipmentState?.reattempt_slot}`;
    } else if (sample.gold.action === 'address_update') {
      const write = tms.writeLog.find((w) => w.action === 'address_update');
      const payload = write?.payload as { line1?: string; landmark?: string; pincode?: string } | undefined;

      let pinRejectedOk = true;
      if (sample.gold.must_reject_pincode) {
        pinRejectChecks++;
        const firstTurn = outputs[0];
        pinRejectedOk =
          firstTurn?.nextState === 'awaiting_info' &&
          firstTurn.pendingAction === null &&
          tms.writeLog.every((w) => (w.payload as { pincode?: string })?.pincode !== sample.gold.must_reject_pincode);
        if (pinRejectedOk) pinRejectPassed++;
      }

      const norm = (s?: string) => (s || '').trim().toLowerCase();
      ok =
        pinRejectedOk &&
        last?.actionExecuted === 'address_update' &&
        last.actionSucceeded === true &&
        shipmentState?.status === 'address_updated' &&
        norm(shipmentState?.address?.pincode) === norm(sample.gold.pincode) &&
        norm(shipmentState?.address?.landmark) === norm(sample.gold.landmark) &&
        norm(shipmentState?.address?.line1) === norm(sample.gold.line1) &&
        norm(payload?.pincode) === norm(sample.gold.pincode);

      if (!ok) {
        detail = `pinRejected=${pinRejectedOk} expected=${JSON.stringify({
          line1: sample.gold.line1,
          landmark: sample.gold.landmark,
          pincode: sample.gold.pincode,
        })} actual=${JSON.stringify(shipmentState?.address)}`;
      }
    }

    byLanguage[sample.language] ??= { total: 0, passed: 0, accuracy: 0 };
    byLanguage[sample.language].total++;
    byReason[sample.reason_code] ??= { total: 0, passed: 0, accuracy: 0 };
    byReason[sample.reason_code].total++;

    if (ok) {
      passed++;
      byLanguage[sample.language].passed++;
      byReason[sample.reason_code].passed++;
    } else {
      const cat = `${sample.gold.action}:${sample.language}`;
      failureCategories[cat] = (failureCategories[cat] ?? 0) + 1;
      failures.push({
        id: sample.conversation_id,
        lang: sample.language,
        reason: sample.reason_code,
        expected: sample.gold.action,
        actual: last?.actionExecuted || last?.intent || 'none',
        detail,
      });
    }
  }

  for (const s of Object.values(byLanguage)) s.accuracy = Number((s.passed / s.total).toFixed(4));
  for (const s of Object.values(byReason)) s.accuracy = Number((s.passed / s.total).toFixed(4));

  const report = {
    totalCases: rows.length,
    passedCases: passed,
    failedCases: rows.length - passed,
    accuracy: Number((passed / rows.length).toFixed(4)),
    byLanguage,
    byReason,
    failureCategories,
    fieldCorrectness: {
      structuredReattemptRate:
        structuredSlotChecks > 0 ? Number((structuredSlotPassed / structuredSlotChecks).toFixed(4)) : 1,
      pincodeRejectionRate:
        pinRejectChecks > 0 ? Number((pinRejectPassed / pinRejectChecks).toFixed(4)) : 1,
    },
    aiUsage: {
      calls: 0,
      provider: 'deterministic_fast_path',
      estimatedCostInr: 0,
      note: 'Eval harness uses deterministic pipeline (0 external LLM spend); Workers AI is invoked in live mode only on ambiguous turns.',
    },
    sampleFailures: failures.slice(0, 15),
    executedAt: new Date().toISOString(),
  };

  fs.writeFileSync('eval-report.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (passed < rows.length) {
    process.exitCode = 1;
  }
}

void main();
