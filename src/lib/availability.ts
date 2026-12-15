// Database-backed availability helpers: doctors, free slots, and nearest real alternatives.

import { CLINIC_TODAY } from './clinic';
import { query } from './db';
import { doctorWorksOn, generateSlotTimes, isClinicClosed, validateSlot, type DoctorRow } from './scheduling';
import { addDays, formatFullDate, formatShortDate, formatWeekday, karachiToUtcDate, parseDateStr, timeToMinutes } from './time';

export async function listDoctors(): Promise<DoctorRow[]> {
  const res = await query<DoctorRow>(
    'SELECT id, name, speciality, working_days, start_time, end_time FROM doctors ORDER BY id'
  );
  return res.rows;
}

export async function getDoctorById(id: number): Promise<DoctorRow | null> {
  const res = await query<DoctorRow>(
    'SELECT id, name, speciality, working_days, start_time, end_time FROM doctors WHERE id = $1',
    [id]
  );
  return res.rows[0] ?? null;
}

// Extra words patients use for each doctor (matched against the doctor's name/speciality).
const SPECIALITY_KEYWORDS: Record<string, string[]> = {
  'Dr. Nadia Rehman': ['general', 'physician', 'gp', 'family', 'general physician', 'family doctor'],
  'Dr. Kashif Mir': ['dentist', 'dental', 'tooth', 'teeth', 'dant', 'daant', 'tooth doctor'],
  'Dr. Amna Farooq': [
    'paediatrician', 'pediatrician', 'paediatrics', 'pediatrics', 'child', 'children', 'kids',
    'child specialist', 'children specialist', 'bacche', 'bachon', 'bachay', 'bacchon', 'bachoun',
  ],
};

export interface DoctorResolution {
  doctor: DoctorRow | null;
  candidates: DoctorRow[];
}

/** Resolve a doctor from free text like "Dr. Nadia", "nadia", "dentist", or a numeric id. */
export async function resolveDoctor(input: unknown): Promise<DoctorResolution> {
  const doctors = await listDoctors();
  if (typeof input === 'number' || (typeof input === 'string' && /^\d+$/.test(input.trim()))) {
    const doctor = doctors.find((d) => d.id === Number(input)) ?? null;
    return { doctor, candidates: doctor ? [doctor] : [] };
  }
  if (typeof input !== 'string' || !input.trim()) return { doctor: null, candidates: [] };

  const text = input
    .toLowerCase()
    .replace(/\bdr\.?\b/g, ' ')
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return { doctor: null, candidates: [] };

  const stop = new Set(['the', 'doctor', 'clinic', 'with', 'for', 'of', 'at', 'on', 'please', 'me', 'my', 'a', 'an', 'to']);
  const tokens = text.split(' ').filter((t) => t.length > 1 && !stop.has(t));

  const scored = doctors
    .map((d) => {
      const full = d.name.toLowerCase().replace(/\bdr\.?\b/g, ' ').replace(/[^a-z\s]/g, ' ').replace(/\s+/g, ' ').trim();
      const parts = full.split(' ');
      let score = 0;
      for (const tok of tokens) {
        if (parts.includes(tok)) score += 3;
        else if (full.includes(tok)) score += 2;
      }
      const specWords = `${d.speciality} ${(SPECIALITY_KEYWORDS[d.name] ?? []).join(' ')}`
        .toLowerCase()
        .split(/[\s()]+/)
        .filter(Boolean);
      for (const tok of tokens) {
        if (specWords.includes(tok)) score += 2;
        else if (tok.length >= 4 && specWords.some((w) => w.includes(tok) || tok.includes(w))) score += 2;
      }
      for (const phrase of SPECIALITY_KEYWORDS[d.name] ?? []) {
        if (phrase.includes(' ') && text.includes(phrase)) score += 3;
      }
      return { d, score };
    })
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score);

  if (!scored.length) return { doctor: null, candidates: [] };
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    return { doctor: null, candidates: scored.map((s) => s.d) };
  }
  return { doctor: scored[0].d, candidates: scored.map((s) => s.d) };
}

async function getBookedStarts(doctorId: number, from: Date, to: Date): Promise<Set<string>> {
  const res = await query<{ start_at: Date }>(
    `SELECT start_at FROM appointments
     WHERE doctor_id = $1 AND status = 'BOOKED' AND start_at >= $2 AND start_at < $3`,
    [doctorId, from, to]
  );
  return new Set(res.rows.map((r) => new Date(r.start_at).toISOString()));
}

export interface FreeSlotsResult {
  dateStr: string;
  weekday: string;
  closed: boolean;
  doctorWorks: boolean;
  slots: string[];
}

/** Free bookable slots for a doctor on a specific Karachi date (from the database). */
export async function getFreeSlotsForDate(doctor: DoctorRow, dateStr: string): Promise<FreeSlotsResult> {
  const weekday = formatWeekday(dateStr);
  if (isClinicClosed(dateStr)) return { dateStr, weekday, closed: true, doctorWorks: false, slots: [] };
  if (!doctorWorksOn(doctor, dateStr)) return { dateStr, weekday, closed: false, doctorWorks: false, slots: [] };

  const dayStart = karachiToUtcDate(dateStr, '00:00');
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const booked = await getBookedStarts(doctor.id, dayStart, dayEnd);

  const slots: string[] = [];
  for (const t of generateSlotTimes(doctor)) {
    const check = validateSlot(doctor, dateStr, t);
    if (check.ok && !booked.has(check.startAt.toISOString())) slots.push(t);
  }
  return { dateStr, weekday, closed: false, doctorWorks: true, slots };
}

export interface AltSlot {
  date: string;
  time: string;
  /** "11:30 on Fri 18 Dec" */
  label: string;
  /** "Friday 18 December 2026 at 11:30" */
  fullLabel: string;
}

export interface AltDay {
  date: string;
  weekday: string;
  slots: AltSlot[];
}

export interface Alternatives {
  requestedDate: string | null;
  sameDay: AltSlot[];
  nextDays: AltDay[];
}

function altSlot(date: string, time: string): AltSlot {
  return {
    date,
    time,
    label: `${time} on ${formatShortDate(date)}`,
    fullLabel: `${formatFullDate(date)} at ${time}`,
  };
}

/**
 * Real free alternatives for a doctor:
 *  - sameDay: up to 4 free slots on the requested date nearest to the requested time, listed in time order
 *  - nextDays: the next 2 working days (with free slots), first 3 slots each
 */
export async function getAlternatives(
  doctor: DoctorRow,
  requestedDate: string | null,
  requestedTime: string | null
): Promise<Alternatives> {
  const sameDay: AltSlot[] = [];
  const baseDate = requestedDate && parseDateStr(requestedDate) ? requestedDate : CLINIC_TODAY;

  if (
    requestedDate &&
    requestedDate >= CLINIC_TODAY &&
    !isClinicClosed(requestedDate) &&
    doctorWorksOn(doctor, requestedDate)
  ) {
    const free = await getFreeSlotsForDate(doctor, requestedDate);
    let slots = free.slots;
    if (requestedTime && /^\d{2}:\d{2}$/.test(requestedTime)) {
      const requestedMinutes = timeToMinutes(requestedTime);
      slots = [...slots].sort(
        (a, b) => Math.abs(timeToMinutes(a) - requestedMinutes) - Math.abs(timeToMinutes(b) - requestedMinutes)
      );
    }
    const nearest = slots.slice(0, 4).sort((a, b) => timeToMinutes(a) - timeToMinutes(b));
    for (const t of nearest) sameDay.push(altSlot(requestedDate, t));
  }

  const nextDays: AltDay[] = [];
  for (let i = 1; i <= 14 && nextDays.length < 2; i++) {
    const date = addDays(baseDate, i);
    if (isClinicClosed(date) || !doctorWorksOn(doctor, date)) continue;
    const free = await getFreeSlotsForDate(doctor, date);
    if (free.slots.length) {
      nextDays.push({
        date,
        weekday: formatWeekday(date),
        slots: free.slots.slice(0, 3).map((t) => altSlot(date, t)),
      });
    }
  }

  return { requestedDate, sameDay, nextDays };
}
