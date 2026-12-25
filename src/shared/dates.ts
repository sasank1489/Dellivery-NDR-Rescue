const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/**
 * Convert a Date to an IST calendar date string (YYYY-MM-DD) and day-of-week (0=Sun..6=Sat).
 */
export function getIstDateParts(baseDate: Date = new Date()): {
  dateStr: string;
  dayOfWeek: number;
  year: number;
  month: number;
  day: number;
} {
  const ist = new Date(baseDate.getTime() + IST_OFFSET_MS);
  const year = ist.getUTCFullYear();
  const month = ist.getUTCMonth() + 1;
  const day = ist.getUTCDate();
  const dayOfWeek = ist.getUTCDay();
  const dateStr = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { dateStr, dayOfWeek, year, month, day };
}

export function addIstDays(baseDate: Date, offsetDays: number): {
  dateStr: string;
  dayOfWeek: number;
  isSunday: boolean;
} {
  const target = new Date(baseDate.getTime() + offsetDays * 24 * 60 * 60 * 1000);
  const parts = getIstDateParts(target);
  return {
    dateStr: parts.dateStr,
    dayOfWeek: parts.dayOfWeek,
    isSunday: parts.dayOfWeek === 0,
  };
}

export function isSundayDate(dateStr: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) return false;
  const [, y, m, d] = match;
  const dt = new Date(Date.UTC(Number(y), Number(m) - 1, Number(d)));
  return dt.getUTCDay() === 0;
}

export interface DateValidationResult {
  valid: boolean;
  dateStr: string;
  reason?: 'invalid_format' | 'out_of_range' | 'sunday';
  suggestedDates: string[];
}

export function getValidReattemptDates(baseDate: Date = new Date()): string[] {
  const dates: string[] = [];
  for (let offset = 0; offset <= 3; offset++) {
    const info = addIstDays(baseDate, offset);
    if (!info.isSunday) {
      dates.push(info.dateStr);
    }
  }
  return dates;
}

export function validateReattemptDate(
  dateStr: string,
  baseDate: Date = new Date()
): DateValidationResult {
  const suggestedDates = getValidReattemptDates(baseDate);
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr);
  if (!match) {
    return { valid: false, dateStr, reason: 'invalid_format', suggestedDates };
  }

  const today = getIstDateParts(baseDate);
  const todayUtc = Date.UTC(today.year, today.month - 1, today.day);
  const targetUtc = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const diffDays = Math.round((targetUtc - todayUtc) / (24 * 60 * 60 * 1000));

  if (diffDays < 0 || diffDays > 3) {
    return { valid: false, dateStr, reason: 'out_of_range', suggestedDates };
  }

  if (isSundayDate(dateStr)) {
    return { valid: false, dateStr, reason: 'sunday', suggestedDates };
  }

  return { valid: true, dateStr, suggestedDates };
}
