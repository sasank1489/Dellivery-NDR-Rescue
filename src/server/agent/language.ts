import type { Language } from '../../shared/types.ts';

const DEVANAGARI_RE = /[\u0900-\u097F]/;
const TAMIL_RE = /[\u0B80-\u0BFF]/;

const HINGLISH_MARKERS = [
  /\b(haan|han|nahi|nahin|chahiye|bhej|bhejo|kal|parso|aaj|subah|dopahar|shaam|sham)\b/i,
  /\b(ghar|galat|pata|naam|bhai|bhaiya|paas|ke\s+paas|sahi\s+hai|theek\s+hai)\b/i,
  /\b(karo|karna|karta|hoon|hun|tha|thi|abhi|wapas|band|bhejna|mat|khao|pagal|bekaar)\b/i,
  /\b(paisa|nahi\s+tha|kar\s+sakta|rahe|dijiye|le\s+lunga|le\s+jao|toh|kya|kyun|kaun|accha|batao)\b/i,
];

export function detectLanguage(text: string, fallback: Language = 'en'): Language {
  const trimmed = text.trim();
  if (!trimmed) return fallback;

  // Preserve current language for universal single-word commands like STOP
  if (/^stop$/i.test(trimmed)) return fallback;

  if (TAMIL_RE.test(trimmed)) return 'ta';
  if (DEVANAGARI_RE.test(trimmed)) return 'hi';

  const hinglishScore = HINGLISH_MARKERS.reduce((acc, re) => acc + (re.test(trimmed) ? 1 : 0), 0);
  if (hinglishScore >= 1) return 'hinglish';

  // If the customer uses clear English cues, switch to English
  if (
    /\b(yes|no|please|tomorrow|morning|afternoon|evening|address|wrong|cancel|refund|discount|deliver|online|payment|sorry|correct|stop|useless|worst)\b/i.test(
      trimmed
    )
  ) {
    return 'en';
  }

  return fallback;
}

export function normalizePreferredLanguage(lang?: string | null): Language {
  if (!lang) return 'en';
  const lower = lang.toLowerCase();
  if (lower.startsWith('ta')) return 'ta';
  if (lower === 'hinglish') return 'hinglish';
  if (lower.startsWith('hi')) return 'hi';
  return 'en';
}
