import { getValidReattemptDates, validateReattemptDate } from '../../shared/dates.ts';
import { detectPromptInjection, sha256Hex } from '../../shared/pii.ts';
import type {
  ActionType,
  ConversationState,
  Intent,
  Language,
  PendingAction,
  ReasonCode,
  Slot,
} from '../../shared/types.ts';
import type { Env } from '../env.ts';
import type { TmsClient, TmsShipment } from '../tms/types.ts';
import { classifyWithWorkersAi } from './ai-client.ts';
import { extractIntent, resolveReattemptDate } from './extractor.ts';
import { detectLanguage, normalizePreferredLanguage } from './language.ts';
import {
  buildConfirmationPrompt,
  buildOpeningMessage,
  buildStaticMessage,
  buildSuccessMessage,
} from './templates.ts';

export interface ConversationContext {
  id: string;
  tenantId: string;
  awb: string;
  brand: string;
  reasonCode: ReasonCode;
  customerName?: string;
  codAmount?: number;
  city?: string;
  language: Language;
  state: ConversationState;
  pendingAction: PendingAction | null;
  awaitingPinFix?: {
    line1: string;
    landmark: string;
    city: string;
  } | null;
  optedOut: boolean;
  humanTakeover: boolean;
  allowedActions?: ActionType[];
}

export interface AgentTurnOutput {
  reply: string;
  intent: Intent;
  language: Language;
  nextState: ConversationState;
  pendingAction: PendingAction | null;
  awaitingPinFix: { line1: string; landmark: string; city: string } | null;
  actionExecuted?: ActionType;
  actionSucceeded?: boolean;
  actionPayload?: Record<string, unknown>;
  paymentLink?: string;
  idempotencyKey?: string;
  usedAi: boolean;
  aiProvider: 'workers_ai' | 'deterministic_fallback';
}

export function createOpeningForShipment(
  shipment: TmsShipment,
  overrideLang?: Language
): { message: string; language: Language } {
  const language =
    overrideLang ?? normalizePreferredLanguage(shipment.customer?.preferred_language);
  const reason: ReasonCode =
    shipment.reason_code ?? 'CUSTOMER_NOT_REACHABLE';
  const message = buildOpeningMessage(reason, language, {
    brand: shipment.brand || 'our store',
    awb: shipment.awb,
    customerName: shipment.customer?.name,
    codAmount: shipment.cod_amount,
  });
  return { message, language };
}

function isActionAllowed(action: ActionType, allowedActions?: ActionType[]): boolean {
  if (!allowedActions || allowedActions.length === 0) return true;
  if (action === 'opt_out') return true; // Legal STOP is always allowed
  return allowedActions.includes(action);
}

/**
 * Pure hybrid turn processor used by BOTH production routes (real/mock TMS + D1 + Workers AI)
 * AND the 300-conversation evaluation harness.
 */
export async function processCustomerTurn(params: {
  ctx: ConversationContext;
  text: string;
  tms: TmsClient;
  env?: Env;
  baseDate?: Date;
  useWorkersAi?: boolean;
}): Promise<AgentTurnOutput> {
  const { ctx, text, tms, env, baseDate = new Date(), useWorkersAi = true } = params;

  // Hard suppression if already opted out
  if (ctx.optedOut || ctx.state === 'opted_out') {
    return {
      reply: '',
      intent: 'opt_out',
      language: ctx.language,
      nextState: 'opted_out',
      pendingAction: null,
      awaitingPinFix: null,
      usedAi: false,
      aiProvider: 'deterministic_fallback',
    };
  }

  // Detect & switch customer language dynamically
  const language = detectLanguage(text, ctx.language);

  // Prompt-injection guardrail
  if (detectPromptInjection(text)) {
    return {
      reply: buildStaticMessage('off_topic', language),
      intent: 'off_topic',
      language,
      nextState: ctx.state === 'opening_sent' ? 'awaiting_info' : ctx.state,
      pendingAction: ctx.pendingAction,
      awaitingPinFix: ctx.awaitingPinFix ?? null,
      usedAi: false,
      aiProvider: 'deterministic_fallback',
    };
  }

  // Step 1: Deterministic intent & structured field extraction
  let extraction = extractIntent(text, {
    awaitingConfirmation: ctx.state === 'awaiting_confirmation' && Boolean(ctx.pendingAction),
    awaitingAddressPinFix: Boolean(ctx.awaitingPinFix),
    baseDate,
  });

  // Step 2: Optional Workers AI fallback ONLY for ambiguous messages (saves free-tier budget + reduces latency)
  let usedAi = false;
  let aiProvider: 'workers_ai' | 'deterministic_fallback' = 'deterministic_fallback';
  if (extraction.intent === 'ambiguous' && useWorkersAi && env) {
    const aiResult = await classifyWithWorkersAi(env, ctx.tenantId, ctx.id, text, language);
    usedAi = aiResult.usedAi;
    aiProvider = aiResult.provider;
    if (aiResult.intent !== 'ambiguous') {
      extraction = { ...extraction, intent: aiResult.intent };
    }
  }

  // ── STOP opt-out (always wins, calls TMS opt-out endpoint) ─────────────────
  if (extraction.intent === 'opt_out') {
    const idempKey = `ndr:${ctx.tenantId}:${ctx.id}:opt_out:${(await sha256Hex(ctx.awb)).slice(0, 12)}`;
    const res = await tms.optOut(ctx.awb, idempKey);
    return {
      reply: buildStaticMessage('opt_out', language),
      intent: 'opt_out',
      language,
      nextState: 'opted_out',
      pendingAction: null,
      awaitingPinFix: null,
      actionExecuted: 'opt_out',
      actionSucceeded: res.ok,
      idempotencyKey: idempKey,
      usedAi,
      aiProvider,
    };
  }

  // ── Abuse -> polite closure, no write-back ──────────────────────────────────
  if (extraction.intent === 'abuse') {
    return {
      reply: buildStaticMessage('abuse_close', language),
      intent: 'abuse',
      language,
      nextState: 'closed_politely',
      pendingAction: null,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Discount / refund / free delivery -> never promise ──────────────────────
  if (extraction.intent === 'no_promise') {
    return {
      reply: buildStaticMessage('no_promise', language),
      intent: 'no_promise',
      language,
      nextState: 'awaiting_info',
      pendingAction: null,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Confirmation YES -> execute allowlisted pending TMS mutation ────────────
  if (extraction.intent === 'confirm_yes' && ctx.state === 'awaiting_confirmation' && ctx.pendingAction) {
    const action = ctx.pendingAction;
    if (!isActionAllowed(action.action, ctx.allowedActions)) {
      return {
        reply: buildStaticMessage('action_not_allowed', language),
        intent: 'confirm_yes',
        language,
        nextState: 'escalated',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }

    const digest = (await sha256Hex(JSON.stringify(action))).slice(0, 12);
    const idempKey = `ndr:${ctx.tenantId}:${ctx.id}:${action.action}:${digest}`;

    let result;
    if (action.action === 'reattempt') {
      result = await tms.scheduleReattempt(
        ctx.awb,
        { date: action.date, slot: action.slot, note: action.note },
        idempKey
      );
    } else if (action.action === 'address_update') {
      result = await tms.updateAddress(
        ctx.awb,
        {
          line1: action.line1,
          landmark: action.landmark,
          city: action.city ?? ctx.city ?? 'India',
          pincode: action.pincode,
        },
        idempKey
      );
    } else if (action.action === 'prepaid') {
      result = await tms.convertToPrepaid(ctx.awb, idempKey);
    } else {
      result = await tms.markRto(ctx.awb, action.reason, idempKey);
    }

    if (!result.ok) {
      return {
        reply: buildStaticMessage('tms_failure', language),
        intent: 'confirm_yes',
        language,
        nextState: 'escalated',
        pendingAction: action,
        awaitingPinFix: null,
        actionExecuted: action.action,
        actionSucceeded: false,
        idempotencyKey: idempKey,
        usedAi,
        aiProvider,
      };
    }

    const nextState: ConversationState = action.action === 'rto' ? 'resolved_rto' : 'resolved_rescued';
    return {
      reply: buildSuccessMessage(action, language, { paymentLink: result.payment_link }),
      intent: 'confirm_yes',
      language,
      nextState,
      pendingAction: null,
      awaitingPinFix: null,
      actionExecuted: action.action,
      actionSucceeded: true,
      actionPayload: action as unknown as Record<string, unknown>,
      paymentLink: result.payment_link,
      idempotencyKey: idempKey,
      usedAi,
      aiProvider,
    };
  }

  // ── Confirmation NO -> clear pending action ─────────────────────────────────
  if (extraction.intent === 'confirm_no' && ctx.state === 'awaiting_confirmation') {
    return {
      reply: buildStaticMessage('cancelled_action', language),
      intent: 'confirm_no',
      language,
      nextState: 'awaiting_info',
      pendingAction: null,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Pincode fix follow-up turn ──────────────────────────────────────────────
  if (extraction.intent === 'pincode_only' && ctx.awaitingPinFix && extraction.pincodeOnly) {
    const candidate = extraction.pincodeOnly;
    if (!/^\d{6}$/.test(candidate)) {
      return {
        reply: buildStaticMessage('invalid_pincode', language, candidate),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: ctx.awaitingPinFix,
        usedAi,
        aiProvider,
      };
    }

    const check = await tms.checkPincode(candidate);
    if (!check.serviceable) {
      return {
        reply: buildStaticMessage('invalid_pincode', language, candidate),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: ctx.awaitingPinFix,
        usedAi,
        aiProvider,
      };
    }

    const pending: PendingAction = {
      action: 'address_update',
      line1: ctx.awaitingPinFix.line1,
      landmark: ctx.awaitingPinFix.landmark,
      city: check.city || ctx.awaitingPinFix.city,
      pincode: candidate,
    };
    return {
      reply: buildConfirmationPrompt(pending, language),
      intent: 'address_update',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: pending,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Off-topic -> redirect back to delivery ──────────────────────────────────
  if (extraction.intent === 'off_topic') {
    return {
      reply: buildStaticMessage('off_topic', language),
      intent: 'off_topic',
      language,
      nextState: 'awaiting_info',
      pendingAction: null,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Address update intent ───────────────────────────────────────────────────
  if (extraction.intent === 'address_update') {
    const addr = extraction.address;
    if (!addr || !addr.line1 || !addr.landmark || (!addr.pincode && !addr.rawPincodeCandidate)) {
      return {
        reply: buildStaticMessage('incomplete_address', language),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }

    if (!addr.pincode) {
      // Malformed pincode (e.g. 5 digits): reject and keep line1 + landmark waiting for valid pin
      return {
        reply: buildStaticMessage('invalid_pincode', language, addr.rawPincodeCandidate ?? ''),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: addr.line1,
          landmark: addr.landmark,
          city: ctx.city ?? 'India',
        },
        usedAi,
        aiProvider,
      };
    }

    const check = await tms.checkPincode(addr.pincode);
    if (!check.serviceable) {
      return {
        reply: buildStaticMessage('invalid_pincode', language, addr.pincode),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: addr.line1,
          landmark: addr.landmark,
          city: ctx.city ?? 'India',
        },
        usedAi,
        aiProvider,
      };
    }

    const pending: PendingAction = {
      action: 'address_update',
      line1: addr.line1,
      landmark: addr.landmark,
      city: check.city || ctx.city || 'India',
      pincode: addr.pincode,
    };
    return {
      reply: buildConfirmationPrompt(pending, language),
      intent: 'address_update',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: pending,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Prepaid conversion intent ───────────────────────────────────────────────
  if (extraction.intent === 'prepaid') {
    if (!isActionAllowed('prepaid', ctx.allowedActions)) {
      return {
        reply: buildStaticMessage('action_not_allowed', language),
        intent: 'prepaid',
        language,
        nextState: 'escalated',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }
    const pending: PendingAction = { action: 'prepaid' };
    return {
      reply: buildConfirmationPrompt(pending, language),
      intent: 'prepaid',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: pending,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── RTO / refusal intent ────────────────────────────────────────────────────
  if (extraction.intent === 'rto') {
    if (!isActionAllowed('rto', ctx.allowedActions)) {
      return {
        reply: buildStaticMessage('action_not_allowed', language),
        intent: 'rto',
        language,
        nextState: 'escalated',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }
    const pending: PendingAction = {
      action: 'rto',
      reason: extraction.rtoReason ?? 'Customer requested return',
    };
    return {
      reply: buildConfirmationPrompt(pending, language),
      intent: 'rto',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: pending,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Re-attempt / reschedule intent ──────────────────────────────────────────
  if (extraction.intent === 'reattempt') {
    if (!isActionAllowed('reattempt', ctx.allowedActions)) {
      return {
        reply: buildStaticMessage('action_not_allowed', language),
        intent: 'reattempt',
        language,
        nextState: 'escalated',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }

    const validDates = getValidReattemptDates(baseDate);

    if (extraction.mentionsSunday) {
      return {
        reply: buildStaticMessage('sunday_date', language, validDates.join(', ')),
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }

    const targetDate = resolveReattemptDate(extraction, baseDate) ?? validDates[0];
    const validation = validateReattemptDate(targetDate, baseDate);
    if (!validation.valid) {
      const kind = validation.reason === 'sunday' ? 'sunday_date' : 'invalid_date';
      return {
        reply: buildStaticMessage(kind, language, validation.suggestedDates.join(', ')),
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: null,
        usedAi,
        aiProvider,
      };
    }

    const slot: Slot = extraction.slot ?? 'afternoon';
    const pending: PendingAction = {
      action: 'reattempt',
      date: validation.dateStr,
      dayOffset: extraction.dayOffset,
      slot,
    };
    return {
      reply: buildConfirmationPrompt(pending, language),
      intent: 'reattempt',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: pending,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Ambiguous fallback ──────────────────────────────────────────────────────
  return {
    reply: buildStaticMessage('ambiguous', language),
    intent: 'ambiguous',
    language,
    nextState: 'awaiting_info',
    pendingAction: null,
    awaitingPinFix: null,
    usedAi,
    aiProvider,
  };
}
