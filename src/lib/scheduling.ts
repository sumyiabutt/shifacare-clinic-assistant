// Pure slot-validation rules (no database access here — easy to unit test and explain).

import { CLINIC_TODAY, SLOT_MINUTES, clinicNow } from './clinic';
import {
  WEEKDAYS,
  coerceDateStr,
  formatFullDate,
  formatShortDate,
  formatWeekday,
  karachiToUtcDate,
  minutesToTime,
  parseTimeStr,
  timeToMinutes,
  weekdayOf,
} from './time';

export interface DoctorRow {
  id: number;
  name: string;
  speciality: string;
  working_days: number[]; // 0 = Sunday ... 6 = Saturday
  start_time: string; // "10:00"
  end_time: string; // "13:00"
}

export type SlotErrorCode = 'invalid' | 'past' | 'closed' | 'not_working' | 'misaligned' | 'outside_hours';

export type SlotCheck =
  | { ok: true; startAt: Date; dateStr: string; timeStr: string }
  | { ok: false; code: SlotErrorCode; message: string };

/** Clinic is closed every Saturday and Sunday. */
export function isClinicClosed(dateStr: string): boolean {
  const wd = weekdayOf(dateStr);
  return wd === 0 || wd === 6;
}

export function doctorWorksOn(doctor: DoctorRow, dateStr: string): boolean {
  return doctor.working_days.includes(weekdayOf(dateStr));
}

/** All slot start times for a doctor on a working day, e.g. ["10:00", "10:30", ... "12:30"]. */
export function generateSlotTimes(doctor: DoctorRow): string[] {
  const start = timeToMinutes(doctor.start_time);
  const end = timeToMinutes(doctor.end_time);
  const times: string[] = [];
  for (let t = start; t + SLOT_MINUTES <= end; t += SLOT_MINUTES) times.push(minutesToTime(t));
  return times;
}

/** Last bookable slot start time, e.g. "12:30" for a doctor who works 10:00–13:00. */
export function lastSlotTime(doctor: DoctorRow): string {
  return minutesToTime(timeToMinutes(doctor.end_time) - SLOT_MINUTES);
}

/** "Monday, Wednesday and Friday" */
export function workingDaysLabel(doctor: DoctorRow): string {
  const names = [...doctor.working_days].sort().map((d) => WEEKDAYS[d]);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Validate a requested date + time for a doctor against ALL clinic rules.
 * Checks: valid date/time, not in the past, clinic open (Mon–Fri), doctor works that day,
 * 30-minute grid, inside working hours (last slot starts 30 min before closing).
 */
export function validateSlot(doctor: DoctorRow, dateInput: unknown, timeInput: unknown): SlotCheck {
  const dateStr = coerceDateStr(dateInput);
  if (!dateStr) {
    return { ok: false, code: 'invalid', message: 'The date could not be understood. Please give a date like 2026-12-18.' };
  }
  const timeStr = parseTimeStr(timeInput);
  if (!timeStr) {
    return { ok: false, code: 'invalid', message: 'The time could not be understood. Please give a time like 11:00 or 4:00 PM.' };
  }

  if (dateStr < CLINIC_TODAY) {
    return {
      ok: false,
      code: 'past',
      message: `That date has already passed — the clinic date is ${formatFullDate(CLINIC_TODAY)}, 09:00.`,
    };
  }

  if (isClinicClosed(dateStr)) {
    return {
      ok: false,
      code: 'closed',
      message: `The clinic is closed on ${formatWeekday(dateStr)}s (we are closed every Saturday and Sunday).`,
    };
  }

  if (!doctorWorksOn(doctor, dateStr)) {
    return {
      ok: false,
      code: 'not_working',
      message: `${doctor.name} does not work on ${formatWeekday(dateStr)}s. ${doctor.name} works on ${workingDaysLabel(doctor)}.`,
    };
  }

  const minutes = timeToMinutes(timeStr);
  if (minutes % SLOT_MINUTES !== 0) {
    return {
      ok: false,
      code: 'misaligned',
      message: `Appointments start every 30 minutes (for example 11:00 or 11:30).`,
    };
  }

  const startMin = timeToMinutes(doctor.start_time);
  const endMin = timeToMinutes(doctor.end_time);
  if (minutes < startMin || minutes + SLOT_MINUTES > endMin) {
    return {
      ok: false,
      code: 'outside_hours',
      message: `On ${formatWeekday(dateStr)}s ${doctor.name} is available ${doctor.start_time}–${doctor.end_time} (last bookable slot starts at ${lastSlotTime(doctor)}).`,
    };
  }

  const startAt = karachiToUtcDate(dateStr, timeStr);
  if (startAt.getTime() <= clinicNow().getTime()) {
    return {
      ok: false,
      code: 'past',
      message: `That time has already passed — the clinic clock is ${formatShortDate(CLINIC_TODAY)}, 09:00.`,
    };
  }

  return { ok: true, startAt, dateStr, timeStr };
}
