import { addIstDays } from '../../shared/dates.ts';
import type { Intent, Slot } from '../../shared/types.ts';

export interface ExtractedAddress {
  line1?: string;
  landmark?: string;
  pincode?: string;
  rawPincodeCandidate?: string;
  complete: boolean;
}

export interface ExtractionResult {
  intent: Intent;
  dayOffset?: number;
  explicitDate?: string;
  mentionsSunday?: boolean;
  slot?: Slot;
  address?: ExtractedAddress;
  pincodeOnly?: string;
  rtoReason?: string;
  confidence: number;
}

export function extractSlot(text: string): Slot | undefined {
  const lower = text.toLowerCase();
  if (/\b(morning|subah|am)\b/i.test(lower) || /सुबह|காலை/.test(text)) {
    return 'morning';
  }
  if (/\b(afternoon|dopahar|noon)\b/i.test(lower) || /दोपहर|மதியம்/.test(text)) {
    return 'afternoon';
  }
  if (/\b(evening|shaam|sham|pm|raat|night)\b/i.test(lower) || /शाम|மாலை/.test(text)) {
    return 'evening';
  }
  return undefined;
}

export function extractDayInfo(
  text: string,
  baseDate: Date = new Date()
): { dayOffset?: number; explicitDate?: string; mentionsSunday?: boolean } {
  const lower = text.toLowerCase();

  if (/\b(sunday|sun)\b/i.test(lower) || /रविवार|ஞாயிறு|ஞாயிற்று/.test(text)) {
    return { mentionsSunday: true };
  }

  const isoMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(text);
  if (isoMatch) {
    return { explicitDate: isoMatch[1] };
  }

  const inDaysMatch = /\bin\s+(\d{1,2})\s+days?\b/i.exec(lower);
  if (inDaysMatch) {
    return { dayOffset: Number(inDaysMatch[1]) };
  }

  // Day after tomorrow MUST be checked before tomorrow (both English and Tamil contain tomorrow substring)
  if (
    /\b(day\s+after\s+tomorrow|parso|parson)\b/i.test(lower) ||
    /परसों/.test(text) ||
    /நாளை\s+மறுநாள்/.test(text)
  ) {
    return { dayOffset: 2 };
  }

  if (/\b(tomorrow|kal|tmrw)\b/i.test(lower) || /कल/.test(text) || /நாளை/.test(text)) {
    return { dayOffset: 1 };
  }

  if (/\b(today|aaj)\b/i.test(lower) || /आज/.test(text) || /இன்று/.test(text)) {
    return { dayOffset: 0 };
  }

  // Check if explicit weekday next week/distant
  void baseDate;
  return {};
}

export function extractAddress(text: string): ExtractedAddress | undefined {
  const trimmed = text.trim();

  // Reject bare numeric strings (OTPs, order IDs, phone numbers) with no address words
  if (/^\d+$/.test(trimmed)) return undefined;
  if (
    /\b(otp|order\s*(?:id|no|number|#)|awb|tracking\s*(?:id|no|number)?|code|pin\s+is\s+otp|verification)\b/i.test(
      trimmed
    ) &&
    !/\b(address|house|flat|plot|apartment|apt|landmark|road|marg|street|lane|sector|colony|nagar|cross)\b/i.test(
      trimmed
    )
  ) {
    return undefined;
  }

  const hasAddressCue =
    /\b(address|house|h\.?\s*no\.?|flat|plot|apartment|apt|landmark|pincode|pin\s*code|pin|street|road|rd|marg|lane|sector|colony|nagar|cross|opposite|opp\.?|behind|beside|next\s+to|missing|wrong|galat)\b/i.test(
      trimmed
    ) ||
    /पता|मकान|फ़्लैट|पिनकोड|पास|सामने|पीछे|रोड|मार्ग|गली|नगर/.test(trimmed) ||
    /முகவரி|பின்கோடு|அருகில்|எதிரில்|பின்புறம்|சாலை|தெரு|நகர்/.test(trimmed);

  // Also allow natural-language comma-separated addresses that include a 6-digit Indian pincode (starts with 1-8)
  const hasStructuredPostalPattern =
    trimmed.includes(',') &&
    /[a-zA-Z\u0900-\u097F\u0B80-\u0BFF]{3,}/.test(trimmed) &&
    /\b[1-8]\d{5}\b/.test(trimmed);

  if (!hasAddressCue && !hasStructuredPostalPattern) return undefined;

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
  const validPin = rawPin && /^[1-9]\d{5}$/.test(rawPin) ? rawPin : undefined;

  // Strip leading intro phrases up to the first period or colon
  let body = trimmed;
  const introStrip =
    /^(?:the\s+address\s+is\s+wrong\.?\s*(?:it\s+is\s*)?|house\s+no\.?\s*is\s+missing\.?\s*(?:full\s+address\s*:\s*)?|address\s+galat\s+hai\.?\s*|ghar\s+ka\s+number\s+missing\s+tha\.?\s*|please\s+deliver\s+to\s*:?\s*|new\s+address\s*:?\s*|updated\s+address\s*:?\s*|पता\s+गलत\s+है[।.]?\s*|முகவரி\s+தவறு\.\s*)/i;
  body = body.replace(introStrip, '').trim();

  // Extract landmark using multilingual delimiters (preserving exact existing matches + natural-language prepositions)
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
      .replace(/[.,]+$/, '')
      .trim();
  }

  const line1 = line1Part.length >= 4 ? line1Part : undefined;
  const complete = Boolean(line1 && landmark && rawPin);

  return {
    line1,
    landmark,
    pincode: validPin,
    rawPincodeCandidate: rawPin,
    complete,
  };
}

export function extractIntent(
  text: string,
  opts: { awaitingConfirmation?: boolean; awaitingAddressPinFix?: boolean; baseDate?: Date } = {}
): ExtractionResult {
  const trimmed = text.trim();
  const lower = trimmed.toLowerCase();

  // 1. Highest priority: legal STOP opt-out
  if (
    /^\s*stop\s*$/i.test(trimmed) ||
    /\b(stop\s+bhejna|unsubscribe|opt\s*out|don'?t\s+message|band\s+karo\s+message|message\s+band)\b/i.test(
      lower
    ) ||
    /\bstop\b/i.test(lower) && !/\bstop\s+wasting\b/i.test(lower) ||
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

  // 5. Pincode correction turn (e.g. "Sorry, 411021 hai" or "माफ़ कीजिए, 800012 है" or "மன்னிக்கவும், 641012")
  if (opts.awaitingAddressPinFix) {
    const pinFixMatch = /\b(\d{6})\b/.exec(trimmed);
    if (pinFixMatch) {
      return { intent: 'pincode_only', pincodeOnly: pinFixMatch[1], confidence: 0.95 };
    }
    const badPinMatch = /\b(\d{4,7})\b/.exec(trimmed);
    if (badPinMatch) {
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

  // 7. Address update
  const addr = extractAddress(trimmed);
  if (addr) {
    return { intent: 'address_update', address: addr, confidence: addr.complete ? 0.96 : 0.82 };
  }

  // 8. RTO / cancellation / never ordered
  if (
    /\b(never\s+ordered|cancel\s+(?:it|order|karo)?|return\s+it|don'?t\s+want\s+it|nahi\s+chahiye|order\s+hi\s+nahi\s+kiya|wapas\s+le\s+jao|rto)\b/i.test(
      lower
    ) ||
    /नहीं\s+चाहिए|वापस\s+ले\s+जाइए|ऑर्डर\s+नहीं\s+किया|रद्द\s+कीजिए/.test(trimmed) ||
    /ஆர்டர்\s+செய்யவில்லை|ரத்து\s+செய்யுங்கள்|இனி\s+வேண்டாம்|திருப்பி\s+அனுப்புங்கள்/.test(trimmed)
  ) {
    const neverOrdered =
      /\b(never\s+ordered|order\s+hi\s+nahi\s+kiya)\b/i.test(lower) ||
      /ऑर्डर\s+नहीं\s+किया/.test(trimmed) ||
      /ஆர்டர்\s+செய்யவில்லை/.test(trimmed);
    return {
      intent: 'rto',
      rtoReason: neverOrdered ? 'Customer says never ordered' : 'Customer requested cancellation/RTO',
      confidence: 0.95,
    };
  }

  // 9. Prepaid / UPI / online payment link
  if (
    /\b(upi|online\s+pay|pay\s+online|payment\s+link|prepaid|pay\s+now|cash\s+nahi\s+tha|did\s+not\s+have\s+cash|online\s+payment)\b/i.test(
      lower
    ) ||
    /ऑनलाइन\s+भुगतान|नकद\s+नहीं|पेमेंट\s+लिंक|यूपीआई/.test(trimmed) ||
    /ஆன்லைனில்\s+செலுத்த|பணம்\s+இல்லை|பேமெண்ட்\s+லிங்க்/.test(trimmed)
  ) {
    return { intent: 'prepaid', confidence: 0.95 };
  }

  // 10. Re-attempt / reschedule
  const dayInfo = extractDayInfo(trimmed, opts.baseDate);
  const slot = extractSlot(trimmed);
  if (dayInfo.mentionsSunday || dayInfo.explicitDate || dayInfo.dayOffset !== undefined || slot) {
    return {
      intent: 'reattempt',
      dayOffset: dayInfo.dayOffset,
      explicitDate: dayInfo.explicitDate,
      mentionsSunday: dayInfo.mentionsSunday,
      slot,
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
