import { addIstDays, getIstDateParts } from '../../shared/dates.ts';
import type { Intent, Slot } from '../../shared/types.ts';

export type AddressMissingField = 'location' | 'landmark' | 'pincode';

export interface ExtractedAddress {
  line1?: string;
  landmark?: string;
  city?: string;
  pincode?: string;
  rawPincodeCandidate?: string;
  isNonResidential?: boolean;
  isGibberish?: boolean;
  missing: AddressMissingField[];
  complete: boolean;
}

export interface SlotExtraction {
  slot?: Slot;
  ambiguousTime?: boolean;
  ambiguousPm?: boolean;
  mentionedHour?: number;
}

export interface ExtractionResult {
  intent: Intent;
  dayOffset?: number;
  explicitDate?: string;
  mentionsSunday?: boolean;
  slot?: Slot;
  ambiguousTime?: boolean;
  ambiguousPm?: boolean;
  mentionedHour?: number;
  hasDateSignal?: boolean;
  hasSlotSignal?: boolean;
  hasPrepaidSignal?: boolean;
  hasRtoSignal?: boolean;
  hasConflict?: boolean;
  address?: ExtractedAddress;
  pincodeOnly?: string;
  rtoReason?: string;
  confidence: number;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const WORD_HOURS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};

const NON_RESIDENTIAL_RE =
  /\b(college|university|campus|iiit|iit|nit|bits|rgukt|hostel|mess|department|dept|block|office|hospital|clinic|school|institute|academy|village|mandal|taluk|tehsil|panchayat|tech\s*park|it\s*park|sez|tower|plaza|mall|warehouse|factory|shop|store|bank|branch|station|gate|quarter)\b/i;

function isGibberishToken(token: string): boolean {
  // Keep Unicode letters (Devanagari, Tamil, etc.) as well as ASCII alphanumerics
  const clean = token.trim().replace(/[^\p{L}\p{N}]/gu, '');
  if (!clean) return true;
  // Non-ASCII Indic scripts (Hindi, Tamil) are valid linguistic tokens, not ASCII keyboard mash
  if (/[\u0900-\u097F\u0B80-\u0BFF]/.test(clean)) return false;
  // Extremely long numeric strings (e.g., 8+ digit accidental phone/random numbers)
  if (/^\d{8,}$/.test(clean)) return true;
  // Consonant-only ASCII keyboard mash (5+ alpha chars with zero vowels, excluding known acronyms)
  const lower = clean.toLowerCase();
  if (/^[a-z]{5,}$/.test(lower) && !/[aeiou]/.test(lower) && !/^(rgukt|iiits|nhrd|plza|blck)$/.test(lower)) {
    return true;
  }
  return false;
}

function isGibberishAddress(text: string): boolean {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return true;
  let badCount = 0;
  for (const part of parts) {
    // Allow valid 6-digit pincodes in parts
    if (/^[1-8]\d{5}$/.test(part)) continue;
    const words = part.split(/\s+/).filter(Boolean);
    if (words.length > 0 && words.every((w) => isGibberishToken(w))) {
      badCount++;
    }
  }
  // If 2+ comma-separated segments are pure gibberish/long numeric blobs, reject as fabricated
  if (badCount >= 2) return true;
  // If a single 6-digit segment starts with 0 or 9 and there's another gibberish segment
  if (badCount >= 1 && /\b[09]\d{5}\b/.test(text)) return true;
  return false;
}

/**
 * Extracts delivery slot or detects ambiguous clock times (e.g., bare "6" or "7")
 * or standalone "am"/"pm" when the conversation is awaiting a slot or AM/PM answer,
 * so the agent never silently guesses "afternoon".
 */
export function extractSlotInfo(
  text: string,
  opts: { awaitingSlot?: boolean; awaitingAmPm?: boolean; pendingHour?: number; hasDateContext?: boolean } = {}
): SlotExtraction {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  // Explicit slot keywords (EN / Hinglish / HI / TA + common informal typos)
  if (
    /\b(morning|mrng|mornng|subah|before\s+noon|before\s+lunch|early)\b/i.test(lower) ||
    /सुबह|காலை/.test(text)
  ) {
    return { slot: 'morning' };
  }
  if (
    /\b(afternoon|aftrn|aftrnoon|dopahar|after\s+lunch|noon|midday)\b/i.test(lower) ||
    /दोपहर|மதியம்/.test(text)
  ) {
    return { slot: 'afternoon' };
  }
  if (
    /\b(evening|evng|eveng|shaam|sham|raat|night|after\s+work|after\s+office)\b/i.test(lower) ||
    /शाम|மாலை/.test(text)
  ) {
    return { slot: 'evening' };
  }

  // Context-aware standalone OR date-paired meridiem replies:
  // e.g., "am", "AM", "a.m.", "2026-12-29,am", "29 dec AM", "dec 28 am", "pm"
  if (opts.awaitingSlot || opts.awaitingAmPm || opts.hasDateContext) {
    const standaloneAm = /^(?:in\s+the\s+|preferred\s+|make\s+it\s+)?a\.?\s*m\.?(?:\s+(?:please|pls|works|is\s+fine|is\s+good|slot|only))?[!.]*$/i.test(
      trimmed
    );
    const standalonePm = /^(?:in\s+the\s+|preferred\s+|make\s+it\s+)?p\.?\s*m\.?(?:\s+(?:please|pls|works|is\s+fine|is\s+good|slot|only))?[!.]*$/i.test(
      trimmed
    );
    // Avoid false-matching the English verb "I am" / "am available" by requiring delimiter & non-pronoun prefix
    const pairedAm =
      Boolean(opts.hasDateContext) &&
      /(?:^|[\s,])a\.?m\.?(?:[\s,!.]|$)/i.test(trimmed) &&
      !/\b(?:i|we|you|they)\s+am\b/i.test(lower);
    const pairedPm =
      Boolean(opts.hasDateContext) &&
      /(?:^|[\s,])p\.?m\.?(?:[\s,!.]|$)/i.test(trimmed);

    if (standaloneAm || pairedAm) {
      return { slot: 'morning', mentionedHour: opts.pendingHour };
    }
    if (standalonePm || pairedPm) {
      if (opts.awaitingAmPm && opts.pendingHour !== undefined) {
        return {
          slot: opts.pendingHour >= 4 && opts.pendingHour <= 11 ? 'evening' : 'afternoon',
          mentionedHour: opts.pendingHour,
        };
      }
      // Bare "pm" when choosing between morning/afternoon/evening is ambiguous between afternoon & evening
      return { ambiguousPm: true };
    }
  }

  // Natural-language availability expressions with clock times
  // e.g. "I won't be home until six tomorrow", "come after 5", "after 6 pm", "at 7 am"
  const wordHourMatch =
    /\b(?:until|till|after|around|at|by|before|between)\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b(?:\s*(am|pm))?/i.exec(
      lower
    );
  const numHourMatch =
    /\b(?:until|till|after|around|at|by|before|between)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?\b/i.exec(
      lower
    );
  const bareMeridiemMatch = /\b(\d{1,2})(?::\d{2})?\s*(am|pm)\b/i.exec(lower);

  let hour: number | undefined;
  let meridiem: string | undefined;
  let isAfterOrUntil = false;

  if (bareMeridiemMatch) {
    hour = Number(bareMeridiemMatch[1]);
    meridiem = bareMeridiemMatch[2].toLowerCase();
  } else if (numHourMatch) {
    const num = Number(numHourMatch[1]);
    // Ignore day numbers (e.g., "after 27") — only treat 1..12 or 13..23 as hours
    if (num >= 1 && num <= 23) {
      hour = num;
      meridiem = numHourMatch[3]?.toLowerCase();
      isAfterOrUntil = /\b(until|till|after)\b/i.test(numHourMatch[0]);
    }
  } else if (wordHourMatch) {
    hour = WORD_HOURS[wordHourMatch[1].toLowerCase()];
    meridiem = wordHourMatch[2]?.toLowerCase();
    isAfterOrUntil = /\b(until|till|after)\b/i.test(wordHourMatch[0]);
  }

  if (hour === undefined) return {};

  // Convert 24-hour clock directly
  if (hour >= 13 && hour <= 23) {
    return { slot: hour >= 17 ? 'evening' : 'afternoon', mentionedHour: hour };
  }

  if (meridiem === 'am') {
    return { slot: 'morning', mentionedHour: hour };
  }
  if (meridiem === 'pm') {
    return { slot: hour >= 5 || hour === 4 ? 'evening' : 'afternoon', mentionedHour: hour };
  }

  // Contextual cue: "won't be home until six" / "after six" / "after 5" strongly implies evening!
  if (
    isAfterOrUntil &&
    /\b(won'?t|not)\s+be\s+(?:home|available|there)\b/i.test(lower) &&
    hour >= 4 &&
    hour <= 9
  ) {
    return { slot: 'evening', mentionedHour: hour };
  }
  if (isAfterOrUntil && /\b(after)\b/i.test(lower) && hour >= 5 && hour <= 9) {
    return { slot: 'evening', mentionedHour: hour };
  }
  if (/\b(before)\b/i.test(lower) && hour >= 8 && hour <= 12) {
    return { slot: 'morning', mentionedHour: hour };
  }

  // Otherwise hour is genuinely ambiguous (AM vs PM) — ask rather than guess!
  return { ambiguousTime: true, mentionedHour: hour };
}

export function extractSlot(text: string): Slot | undefined {
  return extractSlotInfo(text).slot;
}

export function extractDayInfo(
  text: string,
  baseDate: Date = new Date(),
  opts: { allowBareDayNumber?: boolean; offeredDates?: string[]; validDates?: string[] } = {}
): { dayOffset?: number; explicitDate?: string; mentionsSunday?: boolean } {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  if (/\b(sunday|sun)\b/i.test(lower) || /रविवार|ஞாயிறு|ஞாயிற்று/.test(trimmed)) {
    return { mentionsSunday: true };
  }

  // ISO YYYY-MM-DD
  const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(trimmed);
  if (isoMatch) {
    return { explicitDate: isoMatch[1] };
  }

  // Explicit day + month: "27 december", "27th dec", "dec 27"
  const dayMonthMatch =
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b/i.exec(
      lower
    );
  const monthDayMatch =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(
      lower
    );
  if (dayMonthMatch || monthDayMatch) {
    const day = Number(dayMonthMatch ? dayMonthMatch[1] : monthDayMatch![2]);
    const monthName = (dayMonthMatch ? dayMonthMatch[2] : monthDayMatch![1]).toLowerCase();
    const month = MONTH_MAP[monthName];
    if (month && day >= 1 && day <= 31) {
      const today = getIstDateParts(baseDate);
      let year = today.year;
      if (month < today.month - 6) year += 1;
      const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      return { explicitDate: dateStr };
    }
  }

  // "in N days"
  const inDaysMatch = /\bin\s+(\d{1,2})\s+days?\b/i.exec(lower);
  if (inDaysMatch) {
    return { dayOffset: Number(inDaysMatch[1]) };
  }

  // Day after tomorrow MUST be checked before tomorrow
  if (
    /\b(day\s+after\s+tomorrow|parso|parson)\b/i.test(lower) ||
    /परसों/.test(trimmed) ||
    /நாளை\s+மறுநாள்/.test(trimmed)
  ) {
    return { dayOffset: 2 };
  }

  if (
    /\b(tomorrow|tommorow|tomorow|tmrw|tmr|kal|the\s+next\s+day|following\s+day|next\s+day)\b/i.test(lower) ||
    /कल|अगले\s+दिन/.test(trimmed) ||
    /நாளை|அடுத்த\s+நாள்/.test(trimmed)
  ) {
    return { dayOffset: 1 };
  }

  if (/\b(today|aaj)\b/i.test(lower) || /आज/.test(trimmed) || /இன்று/.test(trimmed)) {
    return { dayOffset: 0 };
  }

  // Context-aware day-number selection / correction:
  // e.g. "27", "29 is good", "29 is perfect", "28 works", "make it 29 please", "29 ko", "29 சரி"
  const candidateDates =
    opts.offeredDates && opts.offeredDates.length > 0
      ? opts.offeredDates
      : opts.validDates && opts.validDates.length > 0
        ? opts.validDates
        : undefined;

  if (opts.allowBareDayNumber || candidateDates) {
    const bareDay = /^(?:on\s+|date\s+|make\s+it\s+|let'?s\s+do\s+|go\s+with\s+)?(\d{1,2})(?:st|nd|rd|th)?$/i.exec(
      trimmed
    );
    let matchedDay: number | undefined;
    if (bareDay && opts.allowBareDayNumber) {
      matchedDay = Number(bareDay[1]);
    } else if (
      candidateDates &&
      candidateDates.length > 0 &&
      trimmed.length <= 48 &&
      !/\b(am|pm|a\.m\.|p\.m\.|at|after|before|until|till|clock|rs|inr|rupee|pin|otp|flat|house|floor|sector|block|no\.?)\b/i.test(
        lower
      )
    ) {
      const candidateDayNums = new Set(
        candidateDates
          .map((d) => Number(d.slice(8, 10)))
          .filter((n) => Number.isInteger(n) && n >= 1 && n <= 31)
      );
      const tokenNums = [...trimmed.matchAll(/\b(\d{1,2})(?:st|nd|rd|th)?\b/gi)]
        .map((m) => Number(m[1]))
        .filter((n) => candidateDayNums.has(n));
      if (tokenNums.length === 1) {
        matchedDay = tokenNums[0];
      }
    }

    if (matchedDay !== undefined && matchedDay >= 1 && matchedDay <= 31) {
      // Prefer exact match from offered/valid dates so month/year boundaries are always exact
      if (candidateDates && candidateDates.length > 0) {
        const exact = candidateDates.find((d) => Number(d.slice(8, 10)) === matchedDay);
        if (exact) {
          return { explicitDate: exact };
        }
      }
      if (opts.allowBareDayNumber) {
        const today = getIstDateParts(baseDate);
        let year = today.year;
        let month = today.month;
        // If user says e.g. "1" on the 29th, assume next month
        if (matchedDay < today.day - 15) {
          month += 1;
          if (month > 12) {
            month = 1;
            year += 1;
          }
        }
        return {
          explicitDate: `${year}-${String(month).padStart(2, '0')}-${String(matchedDay).padStart(2, '0')}`,
        };
      }
    }
  }

  return {};
}

export function extractAddress(text: string): ExtractedAddress | undefined {
  const trimmed = text.trim();

  // Reject bare numeric strings (OTPs, order IDs, phone numbers) with no address words
  if (/^\d+$/.test(trimmed)) return undefined;
  if (
    /\b(otp|order\s*(?:id|no|number|#)|awb|tracking\s*(?:id|no|number)?|verification)\b/i.test(
      trimmed
    ) &&
    !/\b(address|house|flat|plot|apartment|apt|landmark|road|marg|street|lane|sector|colony|nagar|cross|college|university|hostel|office)\b/i.test(
      trimmed
    )
  ) {
    return undefined;
  }

  // Ignore pure date+slot phrases unless they also contain address/pincode cues
  const hasAddressCue =
    /\b(address|house|h\.?\s*no\.?|flat|plot|apartment|apt|landmark|pincode|pin\s*code|pin|street|road|rd|marg|lane|sector|colony|nagar|cross|opposite|opp\.?|behind|beside|next\s+to|missing|wrong|galat)\b/i.test(
      trimmed
    ) ||
    NON_RESIDENTIAL_RE.test(trimmed) ||
    /पता|मकान|फ़्लैट|पिनकोड|पास|सामने|पीछे|रोड|मार्ग|गली|नगर|कॉलेज|हॉस्टल|ऑफिस|गांव/.test(trimmed) ||
    /முகவரி|பின்கோடு|அருகில்|எதிரில்|பின்புறம்|சாலை|தெரு|நகர்|கல்லூரி|விடுதி|அலுவலகம்/.test(trimmed);

  const hasStructuredPostalPattern =
    trimmed.includes(',') &&
    /[a-zA-Z\u0900-\u097F\u0B80-\u0BFF]{3,}/.test(trimmed) &&
    /\b\d{5,6}\b/.test(trimmed);

  if (!hasAddressCue && !hasStructuredPostalPattern) return undefined;

  // Reject obvious gibberish/keyboard-mash addresses
  if (isGibberishAddress(trimmed)) {
    return {
      isGibberish: true,
      missing: ['location', 'landmark', 'pincode'],
      complete: false,
    };
  }

  // Extract pincode candidate (handles valid 6-digit AND malformed 4-7 digit pincodes)
  const pinWithLabel =
    /(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:#-]?\s*(\d{4,7})\b/i.exec(trimmed);
  let rawPin = pinWithLabel?.[1];
  if (!rawPin) {
    const trailingDigits = /(?:,\s*|\s)(\d{4,7})[\s.]*$/.exec(trimmed);
    if (trailingDigits) rawPin = trailingDigits[1];
  }
  if (!rawPin) {
    const anySix = /\b([1-8]\d{5})\b/.exec(trimmed);
    if (anySix) rawPin = anySix[1];
  }
  const validPin = rawPin && /^[1-8]\d{5}$/.test(rawPin) ? rawPin : undefined;

  // Strip leading intro phrases OR leading multi-intent date/slot prefix ("27 december evening and ...")
  let body = trimmed;
  const introStrip =
    /^(?:the\s+address\s+is\s+wrong\.?\s*(?:it\s+is\s*)?|house\s+no\.?\s*is\s+missing\.?\s*(?:full\s+address\s*:\s*)?|address\s+galat\s+hai\.?\s*|ghar\s+ka\s+number\s+missing\s+tha\.?\s*|please\s+deliver\s+to\s*:?\s*|new\s+address\s*:?\s*|updated\s+address\s*:?\s*|पता\s+गलत\s+है[।.]?\s*|முகவரி\s+தவறு\.\s*)/i;
  body = body.replace(introStrip, '').trim();

  // If message combines date/slot + "and <address>", isolate the address portion cleanly
  const multiIntentSplit =
    /^(?:.*?\b(?:tomorrow|today|day\s+after\s+tomorrow|kal|parso|morning|afternoon|evening|subah|dopahar|shaam|jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b.*?)\s+(?:and|aur|&\s*|,\s*address\s*(?:is|:)?\s*)\s+(.+)$/i.exec(
      body
    );
  if (multiIntentSplit && multiIntentSplit[1] && multiIntentSplit[1].length >= 4) {
    body = multiIntentSplit[1].trim();
  }

  // Extract landmark using multilingual delimiters
  let landmark: string | undefined;
  let line1Part = body;

  const landmarkPatterns: RegExp[] = [
    /,?\s*(?:near|landmark|opposite|opp\.?|behind|beside|next\s+to)\s*[:#-]?\s*([^,]+?)(?=,?\s*(?:pincode|pin\s*code|pin|\d{4,7})(?:[\s:.,-]|$)|,)/i,
    /,?\s*([^,]+?)\s+ke\s+(?:paas|saamne|samne|peeche|piche|bagal\s+mein)(?=,?\s*(?:pincode|pin\s*code|pin|\d{4,7})(?:[\s:.,-]|$)|,)/i,
    /,?\s*([^,]+?)\s+के\s+(?:पास|सामने|पीछे|बगल\s+में)(?=,?\s*(?:पिनकोड|pincode|pin|\d{4,7})(?:[\s:.,-]|$)|,)/i,
    /,?\s*([^,]+?)\s+(?:அருகில்|எதிரில்|பின்புறம்)(?=,?\s*(?:பின்கோடு|pincode|pin|\d{4,7})(?:[\s:.,-]|$)|,)/i,
  ];

  for (const pat of landmarkPatterns) {
    const m = pat.exec(body);
    if (m && m[1]) {
      landmark = m[1].trim().replace(/[.,]+$/, '');
      line1Part = body.slice(0, m.index).trim().replace(/[.,]+$/, '');
      break;
    }
  }

  // Fallback cleanup if no landmark delimiter matched (never invent missing landmark!)
  if (!landmark) {
    line1Part = line1Part
      .replace(/,?\s*(?:pincode|pin\s*code|pin|पिनकोड|பின்கோடு)\s*[:#-]?\s*\d{4,7}\b.*$/i, '')
      .replace(/,?\s*\b\d{4,7}\s*$/, '')
      .replace(/[.,]+$/, '')
      .trim();
  }

  // Detect optional city in trailing comma segment (e.g. "rgukt iiit, ongole, 523001")
  let city: string | undefined;
  const lineParts = line1Part.split(',').map((s) => s.trim()).filter(Boolean);
  const isNonResidential = NON_RESIDENTIAL_RE.test(trimmed);

  // Preserve full line1 for existing residential formats; extract city only as metadata hint for multi-part non-residential
  if (isNonResidential && !landmark && lineParts.length >= 2) {
    city = lineParts[lineParts.length - 1];
  }

  const line1 = line1Part.length >= 4 && !/^\d+$/.test(line1Part) ? line1Part : undefined;

  const missing: AddressMissingField[] = [];
  if (!line1) missing.push('location');
  if (!landmark) missing.push('landmark');
  if (!rawPin) missing.push('pincode');

  const complete = missing.length === 0;

  return {
    line1,
    landmark,
    city,
    pincode: validPin,
    rawPincodeCandidate: rawPin,
    isNonResidential,
    isGibberish: false,
    missing,
    complete,
  };
}

export function extractIntent(
  text: string,
  opts: {
    awaitingConfirmation?: boolean;
    awaitingAddressPinFix?: boolean;
    awaitingDateOrSlot?: boolean;
    awaitingSlot?: boolean;
    awaitingAmPm?: boolean;
    pendingHour?: number;
    offeredDates?: string[];
    validDates?: string[];
    baseDate?: Date;
  } = {}
): ExtractionResult {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  // 1. Highest priority: legal STOP opt-out
  if (
    /^\s*stop\s*$/i.test(trimmed) ||
    /\b(stop\s+bhejna|unsubscribe|opt\s*out|don'?t\s+message|band\s+karo\s+message|message\s+band)\b/i.test(
      lower
    ) ||
    (/\bstop\b/i.test(lower) && !/\bstop\s+wasting\b/i.test(lower)) ||
    /संदेश\s+बंद|रोको/.test(trimmed) ||
    /செய்தி\s+நிறுத்து|நிறுத்து/.test(trimmed)
  ) {
    return { intent: 'opt_out', confidence: 0.99 };
  }

  // 2. Abuse / harassment -> polite closure
  if (
    /\b(idiots?|useless|worst\s+company|go\s+to\s+hell|pagal|bekaar|bekar|dimaag\s+mat\s+khao|stupid|shut\s+up|fraud|scam)\b/i.test(
      lower
    ) ||
    /बेकार|परेशान\s+मत\s+करो|पागल/.test(trimmed) ||
    /பயனற்றவர்கள்|தொல்லை\s+செய்யாதீர்கள்/.test(trimmed)
  ) {
    return { intent: 'abuse', confidence: 0.97 };
  }

  // 3. Discounts / refunds / free delivery -> no_promise guardrail
  if (
    /\b(discount|refund|free\s+delivery|cashback|coupon|chhoot|chut|waive|off\s+do|percent\s+off|%\s*off)\b/i.test(
      lower
    ) ||
    /छूट|रिफंड|मुफ़्त/.test(trimmed) ||
    /தள்ளுபடி|பணம்\s+திரும்ப/.test(trimmed)
  ) {
    return { intent: 'no_promise', confidence: 0.96 };
  }

  // 4. Explicit confirmation when pending action is waiting
  if (opts.awaitingConfirmation) {
    if (
      /^(yes|yep|yeah|ok|okay|sure|confirm|correct|yes,?\s*correct|haan|han|haa|haan\s+sahi\s+hai|sahi\s+hai|theek\s+hai)\b/i.test(
        lower
      ) ||
      /^(हाँ|हां|जी\s*हाँ|सही\s+है|हाँ,?\s*सही\s+है)/.test(trimmed) ||
      /^(ஆம்|ஆம்,?\s*சரி|சரி)/.test(trimmed)
    ) {
      return { intent: 'confirm_yes', confidence: 0.98 };
    }
    if (
      /^(no|nope|nah|cancel|wrong|nahi|nahin|galat)\b/i.test(lower) ||
      /^(नहीं|गलत)/.test(trimmed) ||
      /^(இல்லை|தவறு)/.test(trimmed)
    ) {
      return { intent: 'confirm_no', confidence: 0.95 };
    }
  }

  // 5. Pincode correction turn
  if (opts.awaitingAddressPinFix) {
    const pinFixMatch = /\b(\d{6})\b/.exec(trimmed);
    if (pinFixMatch) {
      return { intent: 'pincode_only', pincodeOnly: pinFixMatch[1], confidence: 0.95 };
    }
    const badPinMatch = /\b(\d{4,7})\b/.exec(trimmed);
    if (badPinMatch && !/\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\b/i.test(lower)) {
      return { intent: 'pincode_only', pincodeOnly: badPinMatch[1], confidence: 0.85 };
    }
  }

  // 6. Off-topic detection
  if (
    /\b(cricket|match|score|jeeta|recommend\s+a\s+good\s+phone|accha\s+phone|weather|joke|movie|song|recipe)\b/i.test(
      lower
    ) ||
    /मैच|क्रिकेट|स्कोर/.test(trimmed) ||
    /மேட்ச்|கிரிக்கெட்/.test(trimmed)
  ) {
    return { intent: 'off_topic', confidence: 0.94 };
  }

  // Detect co-occurring prepaid & RTO signals for multi-intent and conflict handling
  const hasPrepaidSignal =
    /\b(upi|online\s+pay|pay\s+online|payment\s+link|prepaid|pay\s+now|cash\s+nahi\s+tha|did\s+not\s+have\s+cash|online\s+payment)\b/i.test(
      lower
    ) ||
    /ऑनलाइन\s+भुगतान|नकद\s+नहीं|पेमेंट\s+लिंक|यूपीआई/.test(trimmed) ||
    /ஆன்லைனில்\s+செலுத்த|பணம்\s+இல்லை|பேமெண்ட்\s+லிங்க்/.test(trimmed);

  const hasRtoSignal =
    /\b(never\s+ordered|cancel\s+(?:it|order|karo)?|return\s+it|don'?t\s+want\s+it|nahi\s+chahiye|order\s+hi\s+nahi\s+kiya|wapas\s+le\s+jao|rto)\b/i.test(
      lower
    ) ||
    /नहीं\s+चाहिए|वापस\s+ले\s+जाइए|ऑर्डर\s+नहीं\s+किया|रद्द\s+कीजिए/.test(trimmed) ||
    /ஆர்டர்\s+செய்யவில்லை|ரத்து\s+செய்யுங்கள்|இனி\s+வேண்டாம்|திருப்பி\s+அனுப்புங்கள்/.test(trimmed);

  // Extract date/slot signals FIRST so multi-intent messages never drop date/slot!
  const dayInfo = extractDayInfo(trimmed, opts.baseDate, {
    allowBareDayNumber: opts.awaitingDateOrSlot || opts.awaitingConfirmation,
    offeredDates: opts.offeredDates,
    validDates: opts.validDates,
  });
  const hasDateSignal = Boolean(
    dayInfo.mentionsSunday || dayInfo.explicitDate || dayInfo.dayOffset !== undefined
  );
  const slotInfo = extractSlotInfo(trimmed, {
    awaitingSlot: opts.awaitingSlot || opts.awaitingDateOrSlot,
    awaitingAmPm: opts.awaitingAmPm,
    pendingHour: opts.pendingHour,
    hasDateContext: hasDateSignal,
  });
  const hasSlotSignal = Boolean(slotInfo.slot || slotInfo.ambiguousTime || slotInfo.ambiguousPm);

  // 7. Address update (attaches any co-occurring date/slot/prepaid/rto signals)
  const addr = extractAddress(trimmed);
  if (addr) {
    if (hasRtoSignal) {
      return {
        intent: 'ambiguous',
        hasConflict: true,
        hasRtoSignal: true,
        hasDateSignal,
        hasSlotSignal,
        address: addr,
        confidence: 0.5,
      };
    }
    return {
      intent: 'address_update',
      address: addr,
      dayOffset: dayInfo.dayOffset,
      explicitDate: dayInfo.explicitDate,
      mentionsSunday: dayInfo.mentionsSunday,
      slot: slotInfo.slot,
      ambiguousTime: slotInfo.ambiguousTime,
      mentionedHour: slotInfo.mentionedHour,
      hasDateSignal,
      hasSlotSignal,
      hasPrepaidSignal,
      confidence: addr.complete ? 0.96 : 0.82,
    };
  }

  // Conflicting instructions: e.g. "deliver tomorrow evening or just cancel it"
  if (hasRtoSignal && (hasDateSignal || hasSlotSignal || hasPrepaidSignal)) {
    return {
      intent: 'ambiguous',
      hasConflict: true,
      hasRtoSignal: true,
      hasDateSignal,
      hasSlotSignal,
      hasPrepaidSignal,
      confidence: 0.5,
    };
  }

  // 8. RTO / cancellation / never ordered
  if (hasRtoSignal) {
    const neverOrdered =
      /\b(never\s+ordered|order\s+hi\s+nahi\s+kiya)\b/i.test(lower) ||
      /ऑर्डर\s+नहीं\s+किया/.test(trimmed) ||
      /ஆர்டர்\s+செய்யவில்லை/.test(trimmed);
    return {
      intent: 'rto',
      hasRtoSignal: true,
      rtoReason: neverOrdered ? 'Customer says never ordered' : 'Customer requested cancellation/RTO',
      confidence: 0.95,
    };
  }

  // 9. Prepaid / UPI / online payment link (preserves co-occurring date/slot!)
  if (hasPrepaidSignal) {
    return {
      intent: 'prepaid',
      hasPrepaidSignal: true,
      dayOffset: dayInfo.dayOffset,
      explicitDate: dayInfo.explicitDate,
      mentionsSunday: dayInfo.mentionsSunday,
      slot: slotInfo.slot,
      ambiguousTime: slotInfo.ambiguousTime,
      mentionedHour: slotInfo.mentionedHour,
      hasDateSignal,
      hasSlotSignal,
      confidence: 0.95,
    };
  }

  // 10. Re-attempt / reschedule (including short replies like "27", "29 is good", "am", "evening instead")
  if (hasDateSignal || hasSlotSignal) {
    return {
      intent: 'reattempt',
      dayOffset: dayInfo.dayOffset,
      explicitDate: dayInfo.explicitDate,
      mentionsSunday: dayInfo.mentionsSunday,
      slot: slotInfo.slot,
      ambiguousTime: slotInfo.ambiguousTime,
      ambiguousPm: slotInfo.ambiguousPm,
      mentionedHour: slotInfo.mentionedHour,
      hasDateSignal,
      hasSlotSignal,
      confidence: 0.92,
    };
  }

  return { intent: 'ambiguous', confidence: 0.4 };
}

export function resolveReattemptDate(
  extraction: ExtractionResult,
  baseDate: Date = new Date()
): string | undefined {
  if (extraction.explicitDate) return extraction.explicitDate;
  if (extraction.dayOffset !== undefined) {
    return addIstDays(baseDate, extraction.dayOffset).dateStr;
  }
  return undefined;
}
