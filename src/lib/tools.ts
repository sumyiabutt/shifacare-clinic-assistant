// AI tool schemas + their backend implementations.
// Every tool acts for the logged-in patient from the session — never for a name/id given by the AI.

import type { ChatCompletionTool } from 'openai/resources/chat/completions';
import type { SessionUser } from './auth';
import { CLINIC_TODAY } from './clinic';
import { query } from './db';
import type { Lang } from './lang';
import { getAlternatives, getFreeSlotsForDate, listDoctors, resolveDoctor } from './availability';
import { proposeChange, type ToolResult } from './proposals';
import { doctorWorksOn, isClinicClosed, lastSlotTime, workingDaysLabel } from './scheduling';
import { WEEKDAYS, coerceDateStr, formatFullDate, formatWeekday, utcToKarachi } from './time';

export const AI_TOOLS: ChatCompletionTool[] = [
  {
    type: 'function',
    function: {
      name: 'list_doctors',
      description: 'List the clinic doctors with their speciality, working days and working hours.',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_available_slots',
      description:
        'Get the real free appointment slots for a doctor on a specific date. Returns free_slots, or the reason that day is not possible (clinic closed / doctor does not work that day / no free slots) plus the next available days.',
      parameters: {
        type: 'object',
        properties: {
          doctor: { type: 'string', description: 'Doctor name, e.g. "Dr. Nadia Rehman", "Nadia", "Kashif", "Amna" (or speciality like "dentist").' },
          date: { type: 'string', description: 'Date in YYYY-MM-DD format, taken from the calendar in the system prompt.' },
        },
        required: ['doctor', 'date'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'get_my_appointments',
      description:
        "Get the logged-in patient's own appointments (appointment_id, doctor, date, time, status). Use this before rescheduling or cancelling to find the appointment_id and the current date/time.",
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'propose_change',
      description:
        'Propose a booking, reschedule or cancellation for the logged-in patient. The backend validates the slot and returns a confirmation card the patient must Confirm or Cancel. Never claim a change is done yourself.',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['book', 'reschedule', 'cancel'], description: 'What the patient wants to do.' },
          doctor: { type: 'string', description: 'Doctor name for book (e.g. "Dr. Nadia Rehman"). For reschedule the existing appointment doctor is used.' },
          date: { type: 'string', description: 'New appointment date as YYYY-MM-DD (required for book and reschedule).' },
          time: { type: 'string', description: 'New appointment time as 24-hour HH:MM, e.g. "11:00" or "16:00" (required for book and reschedule).' },
          appointment_id: { type: 'integer', description: 'For reschedule/cancel: the appointment_id from get_my_appointments.' },
        },
        required: ['action'],
      },
    },
  },
];

export async function executeTool(name: string, args: Record<string, unknown>, user: SessionUser, lang: Lang): Promise<ToolResult> {
  try {
    switch (name) {
      case 'list_doctors': {
        const docs = await listDoctors();
        return {
          ok: true,
          doctors: docs.map((d) => ({
            id: d.id,
            name: d.name,
            speciality: d.speciality,
            working_days: d.working_days.map((n) => WEEKDAYS[n]),
            hours: `${d.start_time}–${d.end_time}`,
            last_slot: lastSlotTime(d),
          })),
        };
      }

      case 'get_available_slots': {
        const resolved = await resolveDoctor(args.doctor);
        if (!resolved.doctor) {
          return {
            ok: false,
            error:
              resolved.candidates.length > 1
                ? `Ambiguous doctor. Ask which one: ${resolved.candidates.map((c) => c.name).join(', ')}.`
                : 'Unknown doctor. Call list_doctors to see the available doctors.',
          };
        }
        const doctor = resolved.doctor;
        const dateStr = coerceDateStr(args.date);
        if (!dateStr) return { ok: false, error: 'Invalid date. Use YYYY-MM-DD.' };
        if (dateStr < CLINIC_TODAY) {
          return { ok: false, error: `That date is in the past. The clinic date is ${formatFullDate(CLINIC_TODAY)}.` };
        }
        if (isClinicClosed(dateStr)) {
          const alt = await getAlternatives(doctor, dateStr, null);
          return {
            ok: true,
            doctor: doctor.name,
            date: dateStr,
            full_date: formatFullDate(dateStr),
            closed: true,
            reason: 'The clinic is closed on Saturday and Sunday.',
            next_available_days: alt.nextDays.map((d) => ({ full_date: formatFullDate(d.date), weekday: d.weekday, slots: d.slots.map((s) => s.time) })),
          };
        }
        if (!doctorWorksOn(doctor, dateStr)) {
          const alt = await getAlternatives(doctor, dateStr, null);
          return {
            ok: true,
            doctor: doctor.name,
            date: dateStr,
            full_date: formatFullDate(dateStr),
            doctor_works: false,
            reason: `${doctor.name} does not work on ${formatWeekday(dateStr)}s. ${doctor.name} works on ${workingDaysLabel(doctor)}.`,
            next_available_days: alt.nextDays.map((d) => ({ full_date: formatFullDate(d.date), weekday: d.weekday, slots: d.slots.map((s) => s.time) })),
          };
        }
        const free = await getFreeSlotsForDate(doctor, dateStr);
        return {
          ok: true,
          doctor: doctor.name,
          date: dateStr,
          full_date: formatFullDate(dateStr),
          free_slots: free.slots,
          note: free.slots.length ? undefined : 'No free slots are left on this day. Offer the next available days.',
        };
      }

      case 'get_my_appointments': {
        const res = await query<{ id: number; start_at: Date; status: string; reason: string | null; doctor_name: string; speciality: string }>(
          `SELECT a.id, a.start_at, a.status, a.reason, d.name AS doctor_name, d.speciality
           FROM appointments a JOIN doctors d ON d.id = a.doctor_id
           WHERE a.patient_id = $1 ORDER BY a.start_at`,
          [user.id]
        );
        return {
          ok: true,
          appointments: res.rows.map((r) => {
            const k = utcToKarachi(r.start_at);
            return {
              appointment_id: r.id,
              doctor: r.doctor_name,
              speciality: r.speciality,
              date: k.dateStr,
              full_date: formatFullDate(k.dateStr),
              weekday: formatWeekday(k.dateStr),
              time: k.timeStr,
              status: r.status,
              note: r.reason,
            };
          }),
        };
      }

      case 'propose_change':
        return await proposeChange(user, args, lang);

      default:
        return { ok: false, error: `Unknown tool: ${name}` };
    }
  } catch (err) {
    console.error(`[tools] ${name} failed:`, err);
    return { ok: false, error: 'The tool failed unexpectedly. Tell the patient something went wrong and to try again.' };
  }
}
