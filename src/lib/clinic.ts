// Single source of truth for the clinic's "today". CLINIC_TODAY is read ONLY here.
// Everything else in the app asks this file for the date / "now".

import { addDays, formatFullDate, formatShortDate, karachiToUtcDate, parseDateStr, weekdayOf } from './time';

const rawToday = process.env.CLINIC_TODAY ?? '2026-12-15';

export const CLINIC_TIMEZONE = 'Asia/Karachi';
/** The clinic's fixed "today" in Asia/Karachi, e.g. "2026-12-15". */
export const CLINIC_TODAY: string = parseDateStr(rawToday) ?? '2026-12-15';
/** The clinic clock starts at 09:00 on CLINIC_TODAY. Earlier times count as "in the past". */
export const CLINIC_NOW_TIME = '09:00';
/** Appointment slots are 30 minutes long. */
export const SLOT_MINUTES = 30;

/** Real UTC instant that represents "now" for all slot validation. */
export function clinicNow(): Date {
  return karachiToUtcDate(CLINIC_TODAY, CLINIC_NOW_TIME);
}

/** "Clinic date: Tue 15 Dec 2026" — shown on screen. */
export function clinicDateLabel(): string {
  return `Clinic date: ${formatShortDate(CLINIC_TODAY)}`;
}

export interface CalendarDay {
  date: string;
  weekday: number;
  /** "Thu 17 Dec 2026" */
  shortLabel: string;
  /** "Thursday 17 December 2026" */
  fullLabel: string;
  /** "today" | "tomorrow (kal)" | "day after tomorrow (parson)" | "" */
  relative: string;
}

/** The next `days` days starting from CLINIC_TODAY — injected into the AI system prompt. */
export function clinicCalendar(days = 14): CalendarDay[] {
  const list: CalendarDay[] = [];
  for (let i = 0; i < days; i++) {
    const date = addDays(CLINIC_TODAY, i);
    list.push({
      date,
      weekday: weekdayOf(date),
      shortLabel: formatShortDate(date),
      fullLabel: formatFullDate(date),
      relative: i === 0 ? 'today' : i === 1 ? 'tomorrow (kal)' : i === 2 ? 'day after tomorrow (parson)' : '',
    });
  }
  return list;
}
