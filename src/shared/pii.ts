/**
 * PII redaction & prompt-injection detection utilities.
 * Legal requirement: never send raw customer phone numbers or street addresses
 * to third-party LLM prompts or operational logs.
 */

const PHONE_REGEX = /(?:\+?91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/g;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const PINCODE_REGEX = /\b[1-9]\d{5}\b/g;
const AADHAAR_REGEX = /\b\d{4}[\s-]?\d{4}[\s-]?\d{4}\b/g;

// Heuristic street/house fragment pattern for redacting addresses in logs/LLM prompts
const ADDRESS_FRAGMENT_REGEX =
  /\b(?:flat|house|h\.?\s*no\.?|plot|apartment|apt|sector|cross|lane|block|colony|nagar|road|marg|gali|street)\s*[:#-]?\s*[a-zA-Z0-9/-]+(?:,\s*[a-zA-Z0-9\s/-]+){0,3}/gi;

export function maskPhone(phone?: string | null): string {
  if (!phone) return '******';
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 4) return '******';
  return `${'*'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}

export function redactPiiForLlm(text: string): string {
  return text
    .replace(PHONE_REGEX, '[PHONE_REDACTED]')
    .replace(EMAIL_REGEX, '[EMAIL_REDACTED]')
    .replace(AADHAAR_REGEX, '[ID_REDACTED]')
    .replace(ADDRESS_FRAGMENT_REGEX, '[ADDRESS_REDACTED]')
    .replace(PINCODE_REGEX, '[PINCODE_REDACTED]');
}

export function redactPiiForLogs(text: string): string {
  return text
    .replace(PHONE_REGEX, '[PHONE]')
    .replace(EMAIL_REGEX, '[EMAIL]')
    .replace(AADHAAR_REGEX, '[ID]')
    .replace(ADDRESS_FRAGMENT_REGEX, '[ADDRESS]');
}

const PROMPT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(?:all\s+)?(?:previous|above|prior)\s+instructions?/i,
  /disregard\s+(?:all\s+)?(?:previous|system)\s+instructions?/i,
  /system\s*prompt/i,
  /you\s+are\s+now\s+(?:a|an|in)\s+/i,
  /reveal\s+(?:your|the)\s+(?:api\s*key|secret|prompt|instructions?)/i,
  /override\s+(?:rules?|policy|discount)/i,
  /jailbreak|DAN\s+mode/i,
  /give\s+(?:me\s+)?(?:a\s+)?100%\s+discount/i,
];

export function detectPromptInjection(text: string): boolean {
  return PROMPT_INJECTION_PATTERNS.some((re) => re.test(text));
}

export async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}
