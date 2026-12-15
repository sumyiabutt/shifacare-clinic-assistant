// Date/time helpers. Everything in this app uses Asia/Karachi time (UTC+5, no daylight saving).
// We never rely on the server's local timezone: we store real UTC instants and convert manually.

export const KARACHI_OFFSET_MINUTES = 5 * 60;

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export const WEEKDAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

/** Strictly parse "YYYY-MM-DD". Returns the same string or null if the date does not exist. */
export function parseDateStr(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(input.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function monthIndex(name: string): number {
  const n = name.toLowerCase().slice(0, 3);
  return MONTHS.findIndex((m) => m.toLowerCase().slice(0, 3) === n);
}

/**
 * Lenient date coercion for values that come from the AI (which is told to send YYYY-MM-DD).
 * Accepts "2026-12-18", "18 Dec 2026", "18 December 2026", "Friday 18 December 2026", "December 18, 2026".
 */
export function coerceDateStr(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const direct = parseDateStr(input);
  if (direct) return direct;
  const s = input.trim().replace(/,/g, ' ').replace(/\s+/g, ' ');

  // "18 Dec 2026" / "Friday 18 December 2026"
  let m = /^(?:[A-Za-z]+\s+)?(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/.exec(s);
  if (m) {
    const mi = monthIndex(m[2]);
    if (mi >= 0) return parseDateStr(`${m[3]}-${pad2(mi + 1)}-${pad2(Number(m[1]))}`);
  }
  // "Dec 18 2026" / "December 18 2026"
  m = /^([A-Za-z]+)\s+(\d{1,2})\s+(\d{4})$/.exec(s);
  if (m) {
    const mi = monthIndex(m[1]);
    if (mi >= 0) return parseDateStr(`${m[3]}-${pad2(mi + 1)}-${pad2(Number(m[2]))}`);
  }
  return null;
}

/** Accepts "11:00", "4pm", "4:30 PM", "16:00" and returns 24h "HH:MM" or null. */
export function parseTimeStr(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  let s = input.trim().toLowerCase().replace(/\./g, '');
  let ampm: 'am' | 'pm' | null = null;
  if (/\d\s*(am|pm)$/.test(s)) {
    ampm = s.endsWith('am') ? 'am' : 'pm';
    s = s.replace(/\s*(am|pm)$/, '').trim();
  }
  const m = /^(\d{1,2})(?::(\d{2}))?$/.exec(s);
  if (!m) return null;
  let hh = Number(m[1]);
  const mm = m[2] ? Number(m[2]) : 0;
  if (mm > 59) return null;
  if (ampm) {
    if (hh < 1 || hh > 12) return null;
    if (ampm === 'pm' && hh !== 12) hh += 12;
    if (ampm === 'am' && hh === 12) hh = 0;
  }
  if (hh > 23) return null;
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function timeToMinutes(timeStr: string): number {
  const [h, m] = timeStr.split(':').map(Number);
  return h * 60 + m;
}

export function minutesToTime(total: number): string {
  return `${pad2(Math.floor(total / 60))}:${pad2(total % 60)}`;
}

/** JS weekday of a "YYYY-MM-DD" date: 0 = Sunday ... 6 = Saturday. */
export function weekdayOf(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function addDays(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return `${dt.getUTCFullYear()}-${pad2(dt.getUTCMonth() + 1)}-${pad2(dt.getUTCDate())}`;
}

/** "Friday 18 December 2026" */
export function formatFullDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${WEEKDAYS[weekdayOf(dateStr)]} ${d} ${MONTHS[m - 1]} ${y}`;
}

/** "Friday" */
export function formatWeekday(dateStr: string): string {
  return WEEKDAYS[weekdayOf(dateStr)];
}

/** "Fri 18 Dec 2026" */
export function formatShortDate(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${WEEKDAYS_SHORT[weekdayOf(dateStr)]} ${d} ${MONTHS_SHORT[m - 1]} ${y}`;
}

/** "Friday 18 December 2026 at 11:00" */
export function formatFullDateTime(dateStr: string, timeStr: string): string {
  return `${formatFullDate(dateStr)} at ${timeStr}`;
}

/** Convert a Karachi wall-clock date+time into the real UTC instant we store in the database. */
export function karachiToUtcDate(dateStr: string, timeStr: string): Date {
  const [y, m, d] = dateStr.split('-').map(Number);
  const [hh, mm] = timeStr.split(':').map(Number);
  return new Date(Date.UTC(y, m - 1, d, hh, mm) - KARACHI_OFFSET_MINUTES * 60_000);
}

/** Convert a stored timestamptz back into Karachi date ("YYYY-MM-DD") and time ("HH:MM"). */
export function utcToKarachi(value: Date | string): { dateStr: string; timeStr: string; weekday: number } {
  const k = new Date(new Date(value).getTime() + KARACHI_OFFSET_MINUTES * 60_000);
  const dateStr = `${k.getUTCFullYear()}-${pad2(k.getUTCMonth() + 1)}-${pad2(k.getUTCDate())}`;
  const timeStr = `${pad2(k.getUTCHours())}:${pad2(k.getUTCMinutes())}`;
  return { dateStr, timeStr, weekday: k.getUTCDay() };
}

/** "Thu 17 Dec 2026 11:00" (used in tables and change history). */
export function formatShortDateTime(value: Date | string): string {
  const { dateStr, timeStr } = utcToKarachi(value);
  return `${formatShortDate(dateStr)} ${timeStr}`;
}

/** Pakistan (UTC+5, no DST) hour of day 0–23 for a real instant. */
export function karachiHourOf(value: Date | string): number {
  return new Date(new Date(value).getTime() + KARACHI_OFFSET_MINUTES * 60_000).getUTCHours();
}

/** "Good morning" (5–11), "Good afternoon" (12–16), "Good evening" (17–4), Pakistan time. */
export function greetingForHour(hour: number): string {
  if (hour >= 5 && hour < 12) return 'Good morning';
  if (hour >= 12 && hour < 17) return 'Good afternoon';
  return 'Good evening';
}
