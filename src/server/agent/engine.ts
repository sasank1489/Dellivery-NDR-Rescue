import { getIstDateParts, getValidReattemptDates, validateReattemptDate } from '../../shared/dates.ts';
import { detectPromptInjection, redactPiiForLlm, sha256Hex } from '../../shared/pii.ts';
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
import {
  extractWithContextWorkersAi,
  type AiConversationContext,
} from './ai-client.ts';
import {
  checkLocationConsistency,
  extractLocationCandidates,
  lookupPostalCode,
  searchPostalLocation,
} from '../postal/service.ts';
import { extractIntent, resolveReattemptDate } from './extractor.ts';
import { detectLanguage, normalizePreferredLanguage } from './language.ts';
import {
  buildAskCorrectedPinMessage,
  buildConfirmationPrompt,
  buildConflictClarification,
  buildLocationMismatchMessage,
  buildMissingAddressPrompt,
  buildMultiActionConfirmation,
  buildOpeningMessage,
  buildPostalNonexistentMessage,
  buildPostalUnserviceableMessage,
  buildStaticMessage,
  buildSuccessMessage,
  buildSuggestedPinsMessage,
  buildTmsCheckUnavailableMessage,
} from './templates.ts';

export interface ExecutedActionRecord {
  action: ActionType;
  succeeded: boolean;
  payload?: Record<string, unknown>;
  paymentLink?: string;
  idempotencyKey?: string;
  error?: string;
}

export interface PinFixDraft {
  line1: string;
  landmark: string;
  city: string;
  // Optional partial multi-turn draft metadata (persisted seamlessly inside existing JSON column)
  draftDate?: string;
  draftSlot?: Slot;
  awaitingDateOrSlot?: boolean;
  awaitingSlot?: boolean;
  awaitingAmPm?: boolean;
  mentionedHour?: number;
  offeredDates?: string[];
  offeredSlots?: Slot[];
  lastAgentQuestion?: string;
  isNonResidential?: boolean;
  pincode?: string;
  missingLandmarkOnly?: boolean;
  // Persistent multi-action plan executed in dependency-safe sequence upon explicit confirmation
  plannedActions?: PendingAction[];
}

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
  awaitingPinFix?: PinFixDraft | null;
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
  awaitingPinFix: PinFixDraft | null;
  actionExecuted?: ActionType;
  actionSucceeded?: boolean;
  actionPayload?: Record<string, unknown>;
  executedActions?: ExecutedActionRecord[];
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
 * Cleanly separates:
 * 1. Format check (6 digits, starts 1-8)
 * 2. Official India Post directory existence (never trusts TMS valid:true alone)
 * 3. Location consistency (detects clear district/city mismatches)
 * 4. TMS serviceability (never treats valid-but-unserviceable as nonexistent)
 * 5. TMS API availability (never treats HTTP 500/timeout as invalid PIN)
 */
async function validatePostalAndServiceability(params: {
  pincode: string;
  customerText?: string;
  language: Language;
  tms: TmsClient;
  env?: Env;
}): Promise<{
  ok: boolean;
  city?: string;
  state?: string;
  errorReply?: string;
  errorKind?: 'format' | 'nonexistent' | 'mismatch' | 'unserviceable' | 'tms_unavailable';
}> {
  const { pincode, customerText, language, tms, env } = params;

  if (!/^[1-8]\d{5}$/.test(pincode)) {
    return {
      ok: false,
      errorKind: 'format',
      errorReply: buildStaticMessage('invalid_pincode', language, pincode),
    };
  }

  const postal = await lookupPostalCode(pincode, {
    country: 'IN',
    assets: env?.ASSETS,
  });

  if (postal.directoryAvailable && !postal.exists) {
    return {
      ok: false,
      errorKind: 'nonexistent',
      errorReply: buildPostalNonexistentMessage(pincode, language),
    };
  }

  const officialLoc = postal.record
    ? [postal.record.district, postal.record.state].filter(Boolean).join(', ')
    : '';

  if (postal.exists && customerText) {
    const consistency = await checkLocationConsistency(pincode, customerText, {
      country: 'IN',
      assets: env?.ASSETS,
    });
    if (consistency.checked && !consistency.consistent) {
      return {
        ok: false,
        errorKind: 'mismatch',
        errorReply: buildLocationMismatchMessage(
          pincode,
          officialLoc,
          consistency.mentionedLocation || '',
          consistency.suggestedPins ?? [],
          language
        ),
      };
    }
  }

  let check;
  try {
    check = await tms.checkPincode(pincode);
  } catch {
    return {
      ok: false,
      errorKind: 'tms_unavailable',
      errorReply: buildTmsCheckUnavailableMessage(pincode, officialLoc, language),
    };
  }

  if (!check.serviceable) {
    return {
      ok: false,
      errorKind: 'unserviceable',
      errorReply: postal.exists
        ? buildPostalUnserviceableMessage(pincode, officialLoc, language)
        : buildStaticMessage('invalid_pincode', language, pincode),
    };
  }

  return {
    ok: true,
    city: check.city || postal.record?.district,
    state: check.state || postal.record?.state,
  };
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

  const draft = ctx.awaitingPinFix ?? null;
  const awaitingRealPinFix = Boolean(draft && draft.line1 && draft.landmark && !draft.missingLandmarkOnly);
  const awaitingSlot = Boolean(draft?.awaitingSlot);
  const awaitingAmPm = Boolean(draft?.awaitingAmPm);
  const offeredDates = draft?.offeredDates;
  const awaitingDateOrSlot = Boolean(
    draft?.awaitingDateOrSlot ||
    awaitingSlot ||
    awaitingAmPm ||
    (offeredDates && offeredDates.length > 0) ||
    ctx.pendingAction?.action === 'reattempt' ||
    ctx.state === 'awaiting_confirmation'
  );

  const todayIst = getIstDateParts(baseDate).dateStr;
  const validWindowDates = getValidReattemptDates(baseDate);

  // Step 1: Deterministic intent & structured field extraction (fast path — ₹0 AI cost)
  let extraction = extractIntent(text, {
    awaitingConfirmation: ctx.state === 'awaiting_confirmation' && Boolean(ctx.pendingAction),
    awaitingAddressPinFix: awaitingRealPinFix,
    awaitingDateOrSlot,
    awaitingSlot,
    awaitingAmPm,
    pendingHour: draft?.mentionedHour,
    offeredDates,
    validDates: validWindowDates,
    baseDate,
  });

  // Step 2: Context-aware Workers AI structured extraction ONLY when deterministic
  // extraction is ambiguous (preserves ₹0 free-tier budget & sub-second fast path).
  let usedAi = false;
  let aiProvider: 'workers_ai' | 'deterministic_fallback' = 'deterministic_fallback';
  if (extraction.intent === 'ambiguous' && useWorkersAi && env) {
    const missingFields: string[] = [];
    if (draft?.awaitingSlot && !draft.draftSlot) missingFields.push('slot');
    if (draft?.awaitingAmPm) missingFields.push('am_pm');
    if (offeredDates && offeredDates.length > 0 && !draft?.draftDate) missingFields.push('date');
    if (draft?.missingLandmarkOnly) missingFields.push('landmark');
    if (awaitingRealPinFix) missingFields.push('pincode');

    const aiContext: AiConversationContext = {
      state: ctx.state,
      todayIst,
      validDates: validWindowDates,
      lastAgentQuestion: draft?.lastAgentQuestion
        ? redactPiiForLlm(draft.lastAgentQuestion).slice(0, 220)
        : undefined,
      offeredDates: offeredDates?.slice(0, 4),
      offeredSlots: draft?.offeredSlots?.slice(0, 3),
      collectedDate:
        ctx.pendingAction?.action === 'reattempt'
          ? ctx.pendingAction.date
          : draft?.draftDate,
      collectedSlot:
        ctx.pendingAction?.action === 'reattempt'
          ? ctx.pendingAction.slot
          : draft?.draftSlot,
      collectedAddress:
        draft && (draft.line1 || draft.landmark || draft.pincode)
          ? {
              hasLine1: Boolean(draft.line1),
              hasLandmark: Boolean(draft.landmark),
              hasPincode: Boolean(draft.pincode),
              isNonResidential: draft.isNonResidential,
            }
          : undefined,
      missingFields: missingFields.length > 0 ? missingFields : undefined,
      pendingAction: ctx.pendingAction
        ? {
            action: ctx.pendingAction.action,
            date: ctx.pendingAction.action === 'reattempt' ? ctx.pendingAction.date : undefined,
            slot: ctx.pendingAction.action === 'reattempt' ? ctx.pendingAction.slot : undefined,
          }
        : null,
      awaitingConfirmation: ctx.state === 'awaiting_confirmation' && Boolean(ctx.pendingAction),
    };

    const aiResult = await extractWithContextWorkersAi(
      env,
      ctx.tenantId,
      ctx.id,
      text,
      language,
      aiContext
    );
    usedAi = aiResult.usedAi;
    aiProvider = aiResult.provider;

    const aiExt = aiResult.extraction;
    if (aiExt) {
      // Never allow AI to bypass explicit confirmation: confirm_yes only applies
      // when a pendingAction is already awaiting confirmation.
      if (aiExt.intent !== 'ambiguous') {
        extraction = { ...extraction, intent: aiExt.intent };
      } else if (
        (aiExt.date || aiExt.dayNumber || aiExt.slot) &&
        !extraction.hasConflict
      ) {
        extraction = { ...extraction, intent: 'reattempt' };
      }

      if (aiExt.confirmation && ctx.state === 'awaiting_confirmation' && ctx.pendingAction) {
        extraction = { ...extraction, intent: 'confirm_yes' };
      } else if (aiExt.negation && ctx.state === 'awaiting_confirmation') {
        extraction = { ...extraction, intent: 'confirm_no' };
      }

      // Merge structured candidate date (preferring exact match inside offeredDates)
      if (!extraction.explicitDate && aiExt.date) {
        extraction = { ...extraction, explicitDate: aiExt.date, hasDateSignal: true };
      } else if (!extraction.explicitDate && aiExt.dayNumber !== undefined) {
        const matchedOffered = offeredDates?.find(
          (d) => Number(d.slice(8, 10)) === aiExt.dayNumber
        );
        if (matchedOffered) {
          extraction = { ...extraction, explicitDate: matchedOffered, hasDateSignal: true };
        } else {
          const validMatch = getValidReattemptDates(baseDate).find(
            (d) => Number(d.slice(8, 10)) === aiExt.dayNumber
          );
          if (validMatch) {
            extraction = { ...extraction, explicitDate: validMatch, hasDateSignal: true };
          }
        }
      }

      // Merge structured candidate slot
      if (!extraction.slot && aiExt.slot) {
        extraction = { ...extraction, slot: aiExt.slot, hasSlotSignal: true };
      }

      if (!extraction.rtoReason && aiExt.rtoReason) {
        extraction = { ...extraction, rtoReason: aiExt.rtoReason };
      }
    } else if (aiResult.intent !== 'ambiguous') {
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

  // ── Conflicting requests (e.g., reschedule/address + cancel/RTO) ────────────
  if (extraction.hasConflict) {
    return {
      reply: buildConflictClarification(language),
      intent: 'ambiguous',
      language,
      nextState: 'awaiting_info',
      pendingAction: null,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Confirmation YES -> execute single action OR dependency-safe multi-action plan ─
  if (extraction.intent === 'confirm_yes' && ctx.state === 'awaiting_confirmation' && ctx.pendingAction) {
    // Dependency-safe order: address_update -> prepaid -> reattempt -> rto
    const planActions: PendingAction[] =
      draft?.plannedActions && draft.plannedActions.length > 0
        ? draft.plannedActions
        : [ctx.pendingAction];

    const priority: Record<PendingAction['action'], number> = {
      address_update: 1,
      prepaid: 2,
      reattempt: 3,
      rto: 4,
    };
    const ordered = [...planActions].sort((a, b) => priority[a.action] - priority[b.action]);

    const executed: ExecutedActionRecord[] = [];
    const completedMsgs: string[] = [];
    let failedAction: PendingAction | null = null;
    let firstErrorMsg: string | undefined;

    for (const action of ordered) {
      if (!isActionAllowed(action.action, ctx.allowedActions)) {
        executed.push({ action: action.action, succeeded: false, error: 'action_not_allowed' });
        failedAction = action;
        firstErrorMsg = buildStaticMessage('action_not_allowed', language);
        break;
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

      executed.push({
        action: action.action,
        succeeded: result.ok,
        payload: action as unknown as Record<string, unknown>,
        paymentLink: result.payment_link,
        idempotencyKey: idempKey,
        error: result.error,
      });

      if (!result.ok) {
        failedAction = action;
        firstErrorMsg = buildStaticMessage('tms_failure', language);
        break; // Stop sequence on failure while preserving already-completed actions!
      }
      completedMsgs.push(buildSuccessMessage(action, language, { paymentLink: result.payment_link }));
    }

    const lastCompleted = [...executed].reverse().find((e) => e.succeeded);
    const anyFailed = Boolean(failedAction);
    // Preserve the failed action AND every subsequent unexecuted action so recovery
    // never drops outstanding steps and never repeats already-succeeded TMS mutations.
    const remainingActions = anyFailed ? ordered.slice(Math.max(0, executed.length - 1)) : [];
    const remainingNote =
      remainingActions.length > 1
        ? ` Remaining pending: ${remainingActions.slice(1).map((a) => a.action).join(', ')}.`
        : '';
    const reply = anyFailed
      ? completedMsgs.length > 0
        ? `Completed:\n${completedMsgs.join('\n')}\nPending/Failed (${failedAction!.action}): ${firstErrorMsg}${remainingNote}`
        : `${firstErrorMsg!}${remainingNote}`
      : completedMsgs.join('\n');

    const lastAction = lastCompleted?.action ?? failedAction?.action ?? ctx.pendingAction.action;
    const nextState: ConversationState = anyFailed
      ? 'escalated'
      : lastAction === 'rto'
        ? 'resolved_rto'
        : 'resolved_rescued';

    return {
      reply,
      intent: 'confirm_yes',
      language,
      nextState,
      pendingAction: anyFailed ? failedAction : null,
      awaitingPinFix:
        anyFailed && remainingActions.length > 0
          ? {
              line1: '',
              landmark: '',
              city: ctx.city ?? 'India',
              plannedActions: remainingActions,
            }
          : null,
      actionExecuted: lastAction,
      actionSucceeded: !anyFailed,
      actionPayload: lastCompleted?.payload,
      executedActions: executed,
      paymentLink: executed.find((e) => e.paymentLink)?.paymentLink,
      idempotencyKey: lastCompleted?.idempotencyKey ?? executed[0]?.idempotencyKey,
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
  if (extraction.intent === 'pincode_only' && draft && draft.line1 && draft.landmark && extraction.pincodeOnly) {
    const candidate = extraction.pincodeOnly;
    const validation = await validatePostalAndServiceability({
      pincode: candidate,
      customerText: text,
      language,
      tms,
      env,
    });
    if (!validation.ok) {
      return {
        reply: validation.errorReply!,
        intent: 'address_update',
        language,
        nextState: validation.errorKind === 'tms_unavailable' ? 'escalated' : 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: draft,
        usedAi,
        aiProvider,
      };
    }

    const pending: PendingAction = {
      action: 'address_update',
      line1: draft.line1,
      landmark: draft.landmark,
      city: validation.city || draft.city,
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

  // ── Incremental landmark follow-up when we already collected line1 + pincode ─
  if (
    draft?.missingLandmarkOnly &&
    draft.line1 &&
    draft.pincode &&
    (extraction.intent === 'ambiguous' ||
      (extraction.intent === 'address_update' &&
        !extraction.address?.pincode &&
        !extraction.address?.rawPincodeCandidate)) &&
    text.trim().length >= 3 &&
    text.trim().length <= 120
  ) {
    const landmarkClean = text
      .trim()
      .replace(/^(?:near|landmark|opposite|opp\.?|behind|beside|next\s+to)\s*[:#-]?\s*/i, '')
      .trim();
    const pending: PendingAction = {
      action: 'address_update',
      line1: draft.line1,
      landmark: landmarkClean,
      city: draft.city || ctx.city || 'India',
      pincode: draft.pincode,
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

  // ── Address update intent (supports multi-intent + non-residential + incremental) ─
  if (extraction.intent === 'address_update') {
    const addr = extraction.address;
    // Check if message ALSO carried a date/slot (multi-intent!)
    let multiIntentNote: string | undefined;
    let draftDate = draft?.draftDate;
    let draftSlot = draft?.draftSlot;
    if (extraction.hasDateSignal || extraction.hasSlotSignal) {
      const validDates = getValidReattemptDates(baseDate);
      const targetDate = resolveReattemptDate(extraction, baseDate);
      if (targetDate) {
        const dv = validateReattemptDate(targetDate, baseDate);
        if (!dv.valid) {
          multiIntentNote =
            dv.reason === 'sunday'
              ? buildStaticMessage('sunday_date', language, validDates.join(', '))
              : buildStaticMessage('invalid_date', language, validDates.join(', '));
        } else {
          draftDate = dv.dateStr;
          if (extraction.slot) draftSlot = extraction.slot;
          multiIntentNote =
            language === 'en'
              ? `Noted your preferred date ${draftDate}${draftSlot ? ` (${draftSlot})` : ''}.`
              : undefined;
        }
      } else if (extraction.slot) {
        draftSlot = extraction.slot;
      }
    }

    if (!addr || addr.isGibberish) {
      return {
        reply: buildStaticMessage('gibberish_address', language),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: draftDate || draftSlot ? { line1: '', landmark: '', city: ctx.city ?? 'India', draftDate, draftSlot } : null,
        usedAi,
        aiProvider,
      };
    }

    // Merge with any previously collected address fields (preserve valid info across turns!)
    const mergedLine1 = addr.line1 ?? (draft?.line1 || undefined);
    const mergedLandmark = addr.landmark ?? (draft?.landmark || undefined);
    const mergedPin = addr.pincode ?? (draft?.pincode || undefined);
    const mergedCity = addr.city ?? draft?.city ?? ctx.city ?? 'India';

    // If user provided an invalid/malformed pincode (e.g. 5 digits or 999999), check and reject!
    if (addr.rawPincodeCandidate && !addr.pincode) {
      return {
        reply: buildStaticMessage('invalid_pincode', language, addr.rawPincodeCandidate),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: mergedLine1 ?? '',
          landmark: mergedLandmark ?? '',
          city: mergedCity,
          isNonResidential: addr.isNonResidential,
          draftDate,
          draftSlot,
        },
        usedAi,
        aiProvider,
      };
    }

    // Validate official India Post existence, location consistency, AND TMS serviceability
    let resolvedCity = mergedCity;
    if (mergedPin) {
      const validation = await validatePostalAndServiceability({
        pincode: mergedPin,
        customerText: text,
        language,
        tms,
        env,
      });
      if (!validation.ok) {
        return {
          reply: validation.errorReply!,
          intent: 'address_update',
          language,
          nextState: validation.errorKind === 'tms_unavailable' ? 'escalated' : 'awaiting_info',
          pendingAction: null,
          awaitingPinFix: {
            line1: mergedLine1 ?? '',
            landmark: mergedLandmark ?? '',
            city: mergedCity,
            isNonResidential: addr.isNonResidential,
            draftDate,
            draftSlot,
          },
          usedAi,
          aiProvider,
        };
      }
      resolvedCity = validation.city || mergedCity;
    }

    // If customer explicitly said the PIN is wrong/different without giving a new one,
    // preserve previously verified address fields instead of overwriting with the meta-sentence!
    if (
      !mergedPin &&
      /\b(pin|pincode|pin\s*code)\b/i.test(text) &&
      /\b(wrong|different|change|update|galat|alag|badalna)\b/i.test(text)
    ) {
      return {
        reply: buildAskCorrectedPinMessage(language),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: draft?.line1 || mergedLine1 || '',
          landmark: draft?.landmark || mergedLandmark || '',
          city: draft?.city || resolvedCity,
          isNonResidential: draft?.isNonResidential ?? addr.isNonResidential,
          draftDate,
          draftSlot,
        },
        usedAi,
        aiProvider,
      };
    }

    // If no PIN was provided yet, check if the customer named a real Indian locality
    // and suggest verified official India Post PIN codes without inventing one!
    if (!mergedPin && (!mergedLine1 || !mergedLandmark)) {
      const locCandidates = extractLocationCandidates(text);
      for (const cand of locCandidates) {
        const search = await searchPostalLocation(cand, {
          country: 'IN',
          assets: env?.ASSETS,
        });
        const best = search.matches[0];
        if (best && best.postalCodes.length > 0) {
          const distState = [best.district, best.state].filter(Boolean).join(', ');
          return {
            reply: buildSuggestedPinsMessage(
              cand,
              distState,
              best.postalCodes,
              best.totalCount,
              language
            ),
            intent: 'address_update',
            language,
            nextState: 'awaiting_info',
            pendingAction: null,
            awaitingPinFix: {
              line1: mergedLine1 ?? '',
              landmark: mergedLandmark ?? '',
              city: best.district || resolvedCity,
              isNonResidential: addr.isNonResidential,
              draftDate,
              draftSlot,
            },
            usedAi,
            aiProvider,
          };
        }
      }
    }

    // If any required address part is still missing, ask ONLY for what is missing!
    if (!mergedLine1 || !mergedLandmark || !mergedPin) {
      return {
        reply: buildMissingAddressPrompt(language, {
          line1: mergedLine1,
          landmark: mergedLandmark,
          pincode: mergedPin,
          isNonResidential: addr.isNonResidential,
          extraNote: multiIntentNote,
        }),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: mergedLine1 ?? '',
          landmark: mergedLandmark ?? '',
          city: resolvedCity,
          pincode: mergedPin,
          isNonResidential: addr.isNonResidential,
          missingLandmarkOnly: Boolean(mergedLine1 && mergedPin && !mergedLandmark),
          draftDate,
          draftSlot,
        },
        usedAi,
        aiProvider,
      };
    }

    const pendingAddr: PendingAction = {
      action: 'address_update',
      line1: mergedLine1,
      landmark: mergedLandmark,
      city: resolvedCity,
      pincode: mergedPin,
    };

    // If a valid reschedule date + slot were ALSO provided, build a dependency-safe multi-action plan!
    const plannedActions: PendingAction[] = [pendingAddr];
    if (draftDate && draftSlot) {
      plannedActions.push({
        action: 'reattempt',
        date: draftDate,
        slot: draftSlot,
      });
    }
    if (extraction.hasPrepaidSignal && isActionAllowed('prepaid', ctx.allowedActions)) {
      plannedActions.push({ action: 'prepaid' });
    }

    if (plannedActions.length > 1) {
      return {
        reply: buildMultiActionConfirmation(plannedActions, language),
        intent: 'address_update',
        language,
        nextState: 'awaiting_confirmation',
        pendingAction: pendingAddr,
        awaitingPinFix: {
          line1: mergedLine1,
          landmark: mergedLandmark,
          city: resolvedCity,
          pincode: mergedPin,
          plannedActions,
        },
        usedAi,
        aiProvider,
      };
    }

    return {
      reply: multiIntentNote
        ? `${multiIntentNote} ${buildConfirmationPrompt(pendingAddr, language)}`
        : buildConfirmationPrompt(pendingAddr, language),
      intent: 'address_update',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: pendingAddr,
      awaitingPinFix: null,
      usedAi,
      aiProvider,
    };
  }

  // ── Prepaid conversion intent (supports combined prepaid + reattempt plan!) ─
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
    const prepaidAction: PendingAction = { action: 'prepaid' };
    if (extraction.hasDateSignal && extraction.slot) {
      const targetDate = resolveReattemptDate(extraction, baseDate);
      if (targetDate) {
        const dv = validateReattemptDate(targetDate, baseDate);
        if (dv.valid) {
          const plannedActions: PendingAction[] = [
            prepaidAction,
            { action: 'reattempt', date: dv.dateStr, slot: extraction.slot },
          ];
          return {
            reply: buildMultiActionConfirmation(plannedActions, language),
            intent: 'prepaid',
            language,
            nextState: 'awaiting_confirmation',
            pendingAction: prepaidAction,
            awaitingPinFix: { line1: '', landmark: '', city: ctx.city ?? 'India', plannedActions },
            usedAi,
            aiProvider,
          };
        }
      }
    }
    return {
      reply: buildConfirmationPrompt(prepaidAction, language),
      intent: 'prepaid',
      language,
      nextState: 'awaiting_confirmation',
      pendingAction: prepaidAction,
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

  // ── Re-attempt / reschedule intent (with multi-turn memory & zero silent slot guessing) ─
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
      const reply = buildStaticMessage('sunday_date', language, validDates.join(', '));
      return {
        reply,
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: '',
          landmark: '',
          city: ctx.city ?? 'India',
          draftSlot: extraction.slot ?? draft?.draftSlot,
          offeredDates: validDates,
          lastAgentQuestion: redactPiiForLlm(reply).slice(0, 220),
          awaitingDateOrSlot: true,
        },
        usedAi,
        aiProvider,
      };
    }

    // Carry forward previously proposed date/slot when user gives a partial correction
    // (e.g., "evening instead", "am", or "27")
    const prevDate =
      ctx.pendingAction?.action === 'reattempt'
        ? ctx.pendingAction.date
        : draft?.draftDate;
    const prevSlot =
      ctx.pendingAction?.action === 'reattempt'
        ? ctx.pendingAction.slot
        : draft?.draftSlot;

    const extractedDate = resolveReattemptDate(extraction, baseDate);
    const targetDate = extractedDate ?? prevDate ?? validDates[0];
    const validation = validateReattemptDate(targetDate, baseDate);
    if (!validation.valid) {
      const kind = validation.reason === 'sunday' ? 'sunday_date' : 'invalid_date';
      const reply = buildStaticMessage(kind, language, validation.suggestedDates.join(', '));
      return {
        reply,
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: '',
          landmark: '',
          city: ctx.city ?? 'India',
          draftSlot: extraction.slot ?? prevSlot,
          offeredDates: validation.suggestedDates,
          lastAgentQuestion: redactPiiForLlm(reply).slice(0, 220),
          awaitingDateOrSlot: true,
        },
        usedAi,
        aiProvider,
      };
    }

    // Ask AM/PM if user gave an ambiguous bare clock hour (e.g., "at 6" without am/pm)
    if (extraction.ambiguousTime && !extraction.slot) {
      const reply = buildStaticMessage('clarify_am_pm', language, `${extraction.mentionedHour ?? ''}`);
      return {
        reply,
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: '',
          landmark: '',
          city: ctx.city ?? 'India',
          draftDate: validation.dateStr,
          awaitingAmPm: true,
          mentionedHour: extraction.mentionedHour,
          lastAgentQuestion: redactPiiForLlm(reply).slice(0, 220),
          awaitingDateOrSlot: true,
        },
        usedAi,
        aiProvider,
      };
    }

    // Ask afternoon vs evening when user replied bare "pm" without specifying which PM slot
    if (extraction.ambiguousPm && !extraction.slot) {
      const reply = buildStaticMessage('clarify_pm_slot', language);
      return {
        reply,
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: '',
          landmark: '',
          city: ctx.city ?? 'India',
          draftDate: validation.dateStr,
          offeredSlots: ['afternoon', 'evening'],
          awaitingSlot: true,
          lastAgentQuestion: redactPiiForLlm(reply).slice(0, 220),
          awaitingDateOrSlot: true,
        },
        usedAi,
        aiProvider,
      };
    }

    // Never silently guess "afternoon" when no slot was provided!
    const slot: Slot | undefined = extraction.slot ?? prevSlot;
    if (!slot) {
      const reply = buildStaticMessage('ask_slot', language, validation.dateStr);
      return {
        reply,
        intent: 'reattempt',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: '',
          landmark: '',
          city: ctx.city ?? 'India',
          draftDate: validation.dateStr,
          offeredSlots: ['morning', 'afternoon', 'evening'],
          awaitingSlot: true,
          lastAgentQuestion: redactPiiForLlm(reply).slice(0, 220),
          awaitingDateOrSlot: true,
        },
        usedAi,
        aiProvider,
      };
    }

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

  // ── Ambiguous fallback: ask targeted clarification instead of resetting mid-flow ──
  if (draft?.awaitingSlot && draft.draftDate) {
    return {
      reply: buildStaticMessage('ask_slot', language, draft.draftDate),
      intent: 'ambiguous',
      language,
      nextState: 'awaiting_info',
      pendingAction: null,
      awaitingPinFix: draft,
      usedAi,
      aiProvider,
    };
  }
  if (draft?.offeredDates && draft.offeredDates.length > 0) {
    return {
      reply: buildStaticMessage('invalid_date', language, draft.offeredDates.join(', ')),
      intent: 'ambiguous',
      language,
      nextState: 'awaiting_info',
      pendingAction: null,
      awaitingPinFix: draft,
      usedAi,
      aiProvider,
    };
  }

  // If the customer mentioned a known Indian locality without a PIN, suggest verified PIN codes
  const fallbackLocs = extractLocationCandidates(text);
  for (const cand of fallbackLocs) {
    const search = await searchPostalLocation(cand, {
      country: 'IN',
      assets: env?.ASSETS,
    });
    const best = search.matches[0];
    if (best && best.postalCodes.length > 0) {
      const distState = [best.district, best.state].filter(Boolean).join(', ');
      return {
        reply: buildSuggestedPinsMessage(
          cand,
          distState,
          best.postalCodes,
          best.totalCount,
          language
        ),
        intent: 'address_update',
        language,
        nextState: 'awaiting_info',
        pendingAction: null,
        awaitingPinFix: {
          line1: draft?.line1 ?? '',
          landmark: draft?.landmark ?? '',
          city: best.district || draft?.city || ctx.city || 'India',
          draftDate: draft?.draftDate,
          draftSlot: draft?.draftSlot,
        },
        usedAi,
        aiProvider,
      };
    }
  }
  return {
    reply: buildStaticMessage('ambiguous', language),
    intent: 'ambiguous',
    language,
    nextState: 'awaiting_info',
    pendingAction: null,
    awaitingPinFix: draft,
    usedAi,
    aiProvider,
  };
}
