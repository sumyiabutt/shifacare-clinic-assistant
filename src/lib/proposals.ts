// Proposals, confirmation and cancellation.
// The AI can only create a pending_proposal. Nothing in `appointments` changes until the
// patient presses Confirm, which calls confirmProposal() in a database transaction.

import type { SessionUser } from './auth';
import { getAlternatives, getDoctorById, listDoctors, resolveDoctor, type Alternatives } from './availability';
import { CLINIC_TODAY } from './clinic';
import { isUniqueViolation, query, withTransaction } from './db';
import type { Lang } from './lang';
import { validateSlot, workingDaysLabel, type DoctorRow, type SlotErrorCode } from './scheduling';
import {
  coerceDateStr,
  formatFullDate,
  formatFullDateTime,
  formatShortDate,
  formatWeekday,
  parseTimeStr,
  utcToKarachi,
} from './time';
import type { ProposalAction, ProposalCard } from './types';

export type { ProposalAction, ProposalCard } from './types';

export interface ToolResult {
  ok: boolean;
  /** When true, the backend already wrote the complete answer — the AI is not called again. */
  final?: boolean;
  replyEn?: string;
  replyUr?: string;
  proposal?: ProposalCard;
  [key: string]: unknown;
}

export interface PendingProposalRow {
  id: number;
  user_id: number;
  action: ProposalAction;
  appointment_id: number | null;
  doctor_id: number | null;
  new_start: Date | null;
  expires_at: Date;
  status: 'PENDING' | 'CONFIRMED' | 'CANCELLED' | 'EXPIRED';
}

interface ApptRow {
  id: number;
  doctor_id: number;
  patient_id: number;
  start_at: Date;
  status: string;
  doctor_name: string;
}

export interface ConfirmResult {
  ok: boolean;
  code: string;
  reply: string;
}

// ---------------------------------------------------------------------------
// Pending proposal lookups
// ---------------------------------------------------------------------------

export async function getLatestPendingProposal(userId: number): Promise<PendingProposalRow | null> {
  const res = await query<PendingProposalRow>(
    `SELECT id, user_id, action, appointment_id, doctor_id, new_start, expires_at, status
     FROM pending_proposals
     WHERE user_id = $1 AND status = 'PENDING' AND expires_at > now()
     ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  return res.rows[0] ?? null;
}

/** Rebuild the confirmation card for a pending proposal (used after a page refresh). */
export async function buildPendingCard(proposal: PendingProposalRow, lang: Lang): Promise<ProposalCard | null> {
  if (proposal.status !== 'PENDING') return null;
  const expiresAt = new Date(proposal.expires_at).toISOString();
  if (proposal.action === 'cancel') {
    if (!proposal.appointment_id) return null;
    const appt = await loadAppointmentWithDoctor(proposal.appointment_id, proposal.user_id);
    if (!appt) return null;
    const k = utcToKarachi(appt.start_at);
    return cardForCancel(proposal.id, appt.doctor_name, k.dateStr, k.timeStr, lang, expiresAt);
  }
  const doctor = proposal.doctor_id ? await getDoctorById(proposal.doctor_id) : null;
  if (!doctor || !proposal.new_start) return null;
  const newK = utcToKarachi(proposal.new_start);
  if (proposal.action === 'book') {
    return cardForBook(proposal.id, doctor.name, newK.dateStr, newK.timeStr, lang, expiresAt);
  }
  if (!proposal.appointment_id) return null;
  const appt = await loadAppointmentWithDoctor(proposal.appointment_id, proposal.user_id);
  if (!appt) return null;
  const oldK = utcToKarachi(appt.start_at);
  return cardForReschedule(proposal.id, doctor.name, oldK.dateStr, oldK.timeStr, newK.dateStr, newK.timeStr, lang, expiresAt);
}

// ---------------------------------------------------------------------------
// Card builders (all text is produced by backend code, never by the AI)
// ---------------------------------------------------------------------------

function cardForBook(proposalId: number, doctorName: string, dateStr: string, timeStr: string, lang: Lang, expiresAt: string): ProposalCard {
  const full = formatFullDateTime(dateStr, timeStr);
  return {
    proposalId,
    action: 'book',
    title: lang === 'ur' ? 'Booking confirm karein' : 'Confirm booking',
    text:
      lang === 'ur'
        ? `${full} ko ${doctorName} ke saath free hai. Yeh appointment book kar dein?`
        : `${full} with ${doctorName} is free. Book this appointment?`,
    old: null,
    next: { doctor: doctorName, date: formatFullDate(dateStr), time: timeStr },
    confirmLabel: 'Confirm',
    cancelLabel: 'Cancel',
    expiresAt,
  };
}

function cardForReschedule(
  proposalId: number,
  doctorName: string,
  oldDate: string,
  oldTime: string,
  newDate: string,
  newTime: string,
  lang: Lang,
  expiresAt: string
): ProposalCard {
  return {
    proposalId,
    action: 'reschedule',
    title: lang === 'ur' ? 'Reschedule confirm karein' : 'Confirm reschedule',
    text:
      lang === 'ur'
        ? `${formatFullDate(newDate)} ko ${newTime} free hai. Aap ki appointment ${formatFullDateTime(oldDate, oldTime)} se ${formatFullDateTime(newDate, newTime)} par (${doctorName}) shift kar dein?`
        : `${newTime} on ${formatFullDate(newDate)} is free. Move your appointment from ${formatFullDateTime(oldDate, oldTime)} to ${formatFullDateTime(newDate, newTime)} with ${doctorName}?`,
    old: { doctor: doctorName, date: formatFullDate(oldDate), time: oldTime },
    next: { doctor: doctorName, date: formatFullDate(newDate), time: newTime },
    confirmLabel: 'Confirm',
    cancelLabel: 'Cancel',
    expiresAt,
  };
}

function cardForCancel(proposalId: number, doctorName: string, dateStr: string, timeStr: string, lang: Lang, expiresAt: string): ProposalCard {
  return {
    proposalId,
    action: 'cancel',
    title: lang === 'ur' ? 'Cancellation confirm karein' : 'Confirm cancellation',
    text:
      lang === 'ur'
        ? `${doctorName} ke saath ${formatFullDateTime(dateStr, timeStr)} wali appointment cancel kar dein?`
        : `Cancel your appointment with ${doctorName} on ${formatFullDateTime(dateStr, timeStr)}?`,
    old: { doctor: doctorName, date: formatFullDate(dateStr), time: timeStr },
    next: null,
    confirmLabel: 'Confirm',
    cancelLabel: 'Cancel',
    expiresAt,
  };
}

// ---------------------------------------------------------------------------
// Failure replies (always include the real free alternatives from the database)
// ---------------------------------------------------------------------------

function alternativesLines(alt: Alternatives, lang: Lang): string[] {
  const lines: string[] = [];
  if (alt.sameDay.length && alt.requestedDate) {
    const times = alt.sameDay.map((s) => s.time).join(', ');
    lines.push(
      lang === 'ur'
        ? `${formatFullDate(alt.requestedDate)} ke free slots: ${times}.`
        : `Free slots on ${formatFullDate(alt.requestedDate)}: ${times}.`
    );
  }
  if (alt.nextDays.length) {
    lines.push(lang === 'ur' ? 'Agle available din:' : 'Next available days:');
    for (const day of alt.nextDays) {
      lines.push(`• ${formatFullDate(day.date)}: ${day.slots.map((s) => s.time).join(', ')}`);
    }
  }
  return lines;
}

function slotFailureResult(code: string, reason: { en: string; ur: string }, alt: Alternatives, lang: Lang): ToolResult {
  const hasAlternatives = alt.sameDay.length > 0 || alt.nextDays.length > 0;
  const closingEn = hasAlternatives
    ? 'Tell me which slot you prefer and I will prepare it for your confirmation.'
    : 'Please suggest another day or time.';
  const closingUr = hasAlternatives
    ? 'Batayein kaunsa slot lein, main confirmation ke liye tayyar kar deta hoon.'
    : 'Baraye meharbani koi doosra din ya time batayein.';
  return {
    ok: false,
    final: true,
    code,
    reason: reason.en,
    alternatives: alt,
    replyEn: [reason.en, ...alternativesLines(alt, 'en'), closingEn].join('\n'),
    replyUr: [reason.ur, ...alternativesLines(alt, 'ur'), closingUr].join('\n'),
  };
}

function reasonForSlotError(code: SlotErrorCode, doctor: DoctorRow, dateStr: string, timeStr: string): { en: string; ur: string } {
  switch (code) {
    case 'closed':
      return {
        en: `The clinic is closed on ${formatWeekday(dateStr)}s (we are closed every Saturday and Sunday).`,
        ur: `${formatWeekday(dateStr)} ko clinic band hoti hai (Saturday aur Sunday band).`,
      };
    case 'not_working':
      return {
        en: `${doctor.name} does not work on ${formatWeekday(dateStr)}s. ${doctor.name} works on ${workingDaysLabel(doctor)}.`,
        ur: `${doctor.name} ${formatWeekday(dateStr)} ko nahi baithte. ${doctor.name} ${workingDaysLabel(doctor)} ko available hain.`,
      };
    case 'outside_hours':
      return {
        en: `On ${formatWeekday(dateStr)}s ${doctor.name} is available ${doctor.start_time}–${doctor.end_time} (last bookable slot starts at ${formatShortDateTimeTime(doctor.end_time)}).`,
        ur: `${formatWeekday(dateStr)} ko ${doctor.name} ${doctor.start_time}–${doctor.end_time} available hain (aakhri slot ${formatShortDateTimeTime(doctor.end_time)} par shuru hota hai).`,
      };
    case 'misaligned':
      return {
        en: 'Appointments start every 30 minutes (for example 11:00 or 11:30).',
        ur: 'Appointments har 30 minute par shuru hoti hain (jaise 11:00 ya 11:30).',
      };
    case 'past':
      return {
        en: `That date/time has already passed — the clinic clock is ${formatShortDate(CLINIC_TODAY)}, 09:00.`,
        ur: `Yeh date/time guzar chuki hai — clinic ka waqt ${formatShortDate(CLINIC_TODAY)}, 09:00 hai.`,
      };
    default:
      return {
        en: `That date or time (${timeStr}) is not valid.`,
        ur: `Yeh date ya time (${timeStr}) sahi nahi hai.`,
      };
  }
}

// "12:30" helper for the "last slot" wording: end_time minus 30 minutes.
function formatShortDateTimeTime(endTime: string): string {
  const [h, m] = endTime.split(':').map(Number);
  const total = h * 60 + m - 30;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// propose_change tool implementation
// ---------------------------------------------------------------------------

function toInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value;
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) return Number(value.trim());
  return null;
}

async function loadAppointmentWithDoctor(appointmentId: number, patientId: number): Promise<ApptRow | null> {
  const res = await query<ApptRow>(
    `SELECT a.id, a.doctor_id, a.patient_id, a.start_at, a.status, d.name AS doctor_name
     FROM appointments a JOIN doctors d ON d.id = a.doctor_id
     WHERE a.id = $1 AND a.patient_id = $2`,
    [appointmentId, patientId]
  );
  return res.rows[0] ?? null;
}

async function loadBookedAppointments(patientId: number): Promise<ApptRow[]> {
  const res = await query<ApptRow>(
    `SELECT a.id, a.doctor_id, a.patient_id, a.start_at, a.status, d.name AS doctor_name
     FROM appointments a JOIN doctors d ON d.id = a.doctor_id
     WHERE a.patient_id = $1 AND a.status = 'BOOKED'
     ORDER BY a.start_at`,
    [patientId]
  );
  return res.rows;
}

function appointmentSummary(appt: ApptRow) {
  const k = utcToKarachi(appt.start_at);
  return {
    appointment_id: appt.id,
    doctor: appt.doctor_name,
    full_date: formatFullDate(k.dateStr),
    date: k.dateStr,
    time: k.timeStr,
  };
}

async function savePendingProposal(
  userId: number,
  params: { action: ProposalAction; appointmentId: number | null; doctorId: number | null; newStart: Date | null }
): Promise<{ id: number; expiresAt: Date }> {
  return withTransaction(async (client) => {
    // Only one live proposal per patient: older pending ones are superseded.
    await client.query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE user_id = $1 AND status = 'PENDING'`, [userId]);
    const res = await client.query<{ id: number; expires_at: Date }>(
      `INSERT INTO pending_proposals (user_id, action, appointment_id, doctor_id, new_start, expires_at, status)
       VALUES ($1, $2, $3, $4, $5, now() + interval '15 minutes', 'PENDING')
       RETURNING id, expires_at`,
      [userId, params.action, params.appointmentId, params.doctorId, params.newStart]
    );
    return { id: res.rows[0].id, expiresAt: new Date(res.rows[0].expires_at) };
  });
}

export async function proposeChange(user: SessionUser, args: Record<string, unknown>, lang: Lang): Promise<ToolResult> {
  const action = String(args?.action ?? '').trim().toLowerCase();
  if (action === 'cancel') return proposeCancel(user, args, lang);
  if (action !== 'book' && action !== 'reschedule') {
    return { ok: false, error: 'Unknown action. Use action "book", "reschedule" or "cancel".' };
  }

  // 1. Find the appointment (reschedule) or the doctor (book).
  let appointment: ApptRow | null = null;
  let doctor: DoctorRow | null = null;

  if (action === 'reschedule') {
    const appointmentId = toInt(args.appointment_id);
    if (appointmentId) {
      appointment = await loadAppointmentWithDoctor(appointmentId, user.id);
    } else {
      const booked = await loadBookedAppointments(user.id);
      if (booked.length === 1) appointment = booked[0];
      else if (booked.length === 0) {
        return {
          ok: false,
          final: true,
          replyEn: "You don't have any booked appointment to reschedule. You can ask me to book a new appointment instead.",
          replyUr: 'Aap ki koi booked appointment nahi hai jise reschedule kiya ja sake. Aap nayi appointment book kar sakte hain.',
        };
      } else {
        return {
          ok: false,
          error: 'multiple_appointments',
          message: 'The patient has more than one booked appointment. Ask which one to move, then call propose_change again with its appointment_id.',
          appointments: booked.map(appointmentSummary),
        };
      }
    }
    if (!appointment || appointment.status !== 'BOOKED') {
      return { ok: false, error: 'Appointment not found for this patient. Call get_my_appointments first to get the correct appointment_id.' };
    }
    doctor = await getDoctorById(appointment.doctor_id);
    if (!doctor) return { ok: false, error: 'Doctor not found.' };
    if (typeof args.doctor === 'string' && args.doctor.trim()) {
      const named = await resolveDoctor(args.doctor);
      if (named.doctor && named.doctor.id !== doctor.id) {
        return {
          ok: false,
          final: true,
          replyEn: `Rescheduling keeps the same doctor. Your appointment is with ${doctor.name}. To see ${named.doctor.name}, please book a new appointment instead.`,
          replyUr: `Reschedule karne par doctor wohi rehte hain. Aap ki appointment ${doctor.name} ke saath hai. ${named.doctor.name} se milne ke liye nayi appointment book karein.`,
        };
      }
    }
  } else {
    const resolved = await resolveDoctor(args.doctor);
    if (!resolved.doctor) {
      const docs = await listDoctors();
      const list = docs.map((d) => `${d.name} (${d.speciality})`).join(', ');
      const prefixEn = resolved.candidates.length > 1 ? 'Which doctor do you mean? ' : 'I could not find that doctor. ';
      const prefixUr = resolved.candidates.length > 1 ? 'Aap kis doctor ki baat kar rahe hain? ' : 'Yeh doctor nahi mila. ';
      return {
        ok: false,
        final: true,
        replyEn: `${prefixEn}Available doctors: ${list}.`,
        replyUr: `${prefixUr}Available doctors: ${list}.`,
      };
    }
    doctor = resolved.doctor;
  }

  // 2. Date and time are required for book / reschedule.
  const dateStr = coerceDateStr(args.date);
  const timeStr = parseTimeStr(args.time);
  if (!dateStr || !timeStr) {
    return {
      ok: false,
      error: 'missing_or_invalid_date_time',
      message: 'The date or time could not be read. Ask the patient for a clear day and time, then call propose_change again with date as YYYY-MM-DD and time as HH:MM (24-hour).',
    };
  }

  // 3. Validate against clinic rules (working day, hours, 30-min grid, not in the past).
  const check = validateSlot(doctor, dateStr, timeStr);
  if (!check.ok) {
    const reason = reasonForSlotError(check.code, doctor, dateStr, timeStr);
    const alt = await getAlternatives(doctor, dateStr, timeStr);
    return slotFailureResult(check.code, reason, alt, lang);
  }

  // 4. Reschedule to the exact same slot is a no-op.
  if (action === 'reschedule' && appointment && appointment.start_at.getTime() === check.startAt.getTime()) {
    const oldK = utcToKarachi(appointment.start_at);
    return {
      ok: false,
      final: true,
      replyEn: `Your appointment with ${doctor.name} is already at ${formatFullDateTime(oldK.dateStr, oldK.timeStr)} — no change needed.`,
      replyUr: `Aap ki appointment ${doctor.name} ke saath pehle se ${formatFullDateTime(oldK.dateStr, oldK.timeStr)} par hai — koi change ki zaroorat nahi.`,
    };
  }

  // 5. Is the slot free in the database?
  const takenRes = await query<{ id: number }>(
    `SELECT id FROM appointments WHERE doctor_id = $1 AND start_at = $2 AND status = 'BOOKED'`,
    [doctor.id, check.startAt]
  );
  const conflict = takenRes.rows[0];
  if (conflict && !(action === 'reschedule' && appointment && conflict.id === appointment.id)) {
    const alt = await getAlternatives(doctor, dateStr, timeStr);
    const reason = {
      en: `${timeStr} on ${formatFullDate(dateStr)} with ${doctor.name} is already booked.`,
      ur: `${formatFullDate(dateStr)} ko ${timeStr} ${doctor.name} ke saath already booked hai.`,
    };
    return slotFailureResult('slot_taken', reason, alt, lang);
  }

  // 6. Valid + free → store a pending proposal. NOTHING is booked yet.
  const saved = await savePendingProposal(user.id, {
    action: action as ProposalAction,
    appointmentId: appointment?.id ?? null,
    doctorId: doctor.id,
    newStart: check.startAt,
  });
  const expiresIso = saved.expiresAt.toISOString();

  if (action === 'book') {
    const card = cardForBook(saved.id, doctor.name, dateStr, timeStr, lang, expiresIso);
    return {
      ok: true,
      final: true,
      proposal: card,
      replyEn: `${formatFullDateTime(dateStr, timeStr)} with ${doctor.name} is free. Please press Confirm to book it.`,
      replyUr: `${formatFullDateTime(dateStr, timeStr)} ${doctor.name} ke saath free hai. Book karne ke liye Confirm dabayein.`,
    };
  }

  const oldK = utcToKarachi(appointment!.start_at);
  const card = cardForReschedule(saved.id, doctor.name, oldK.dateStr, oldK.timeStr, dateStr, timeStr, lang, expiresIso);
  return {
    ok: true,
    final: true,
    proposal: card,
    replyEn: `${timeStr} on ${formatFullDate(dateStr)} is free. Please press Confirm to move your appointment from ${formatFullDateTime(oldK.dateStr, oldK.timeStr)} to ${formatFullDateTime(dateStr, timeStr)} with ${doctor.name}.`,
    replyUr: `${formatFullDate(dateStr)} ko ${timeStr} free hai. ${formatFullDateTime(oldK.dateStr, oldK.timeStr)} se ${formatFullDateTime(dateStr, timeStr)} par shift karne ke liye Confirm dabayein (${doctor.name}).`,
  };
}

async function proposeCancel(user: SessionUser, args: Record<string, unknown>, lang: Lang): Promise<ToolResult> {
  let appt: ApptRow | null = null;
  const appointmentId = toInt(args.appointment_id);
  if (appointmentId) {
    appt = await loadAppointmentWithDoctor(appointmentId, user.id);
    if (!appt || appt.status !== 'BOOKED') {
      return { ok: false, error: 'Appointment not found for this patient. Call get_my_appointments first to get the correct appointment_id.' };
    }
  } else {
    const booked = await loadBookedAppointments(user.id);
    if (booked.length === 0) {
      return {
        ok: false,
        final: true,
        replyEn: "You don't have any booked appointments to cancel.",
        replyUr: 'Aap ki koi booked appointment nahi hai jo cancel ki ja sake.',
      };
    }
    if (booked.length > 1) {
      return {
        ok: false,
        error: 'multiple_appointments',
        message: 'The patient has more than one booked appointment. Ask which one to cancel, then call propose_change again with its appointment_id.',
        appointments: booked.map(appointmentSummary),
      };
    }
    appt = booked[0];
  }

  const saved = await savePendingProposal(user.id, {
    action: 'cancel',
    appointmentId: appt.id,
    doctorId: appt.doctor_id,
    newStart: null,
  });
  const k = utcToKarachi(appt.start_at);
  const card = cardForCancel(saved.id, appt.doctor_name, k.dateStr, k.timeStr, lang, saved.expiresAt.toISOString());
  return {
    ok: true,
    final: true,
    proposal: card,
    replyEn: `Please press Confirm to cancel your appointment with ${appt.doctor_name} on ${formatFullDateTime(k.dateStr, k.timeStr)}.`,
    replyUr: `Cancel karne ke liye Confirm dabayein: ${appt.doctor_name} ke saath ${formatFullDateTime(k.dateStr, k.timeStr)} wali appointment.`,
  };
}

// ---------------------------------------------------------------------------
// Confirm / cancel (called by POST /api/confirm and POST /api/cancel, or by text "yes"/"no")
// ---------------------------------------------------------------------------

class SlotTakenError extends Error {
  constructor(
    public readonly doctor: DoctorRow,
    public readonly dateStr: string,
    public readonly timeStr: string
  ) {
    super('SLOT_TAKEN');
  }
}

type TxOutcome = { kind: 'result'; result: ConfirmResult };

/**
 * Execute the pending proposal, atomically:
 *  - re-check the slot inside a transaction
 *  - insert / update the appointment (the UNIQUE partial index blocks double booking)
 *  - write a change_log row
 *  - mark the proposal CONFIRMED
 */
export async function confirmProposal(user: SessionUser, proposalId: number, lang: Lang): Promise<ConfirmResult> {
  const ur = lang === 'ur';
  try {
    const outcome = await withTransaction(async (client): Promise<TxOutcome> => {
      const pRes = await client.query<PendingProposalRow>(
        `SELECT id, user_id, action, appointment_id, doctor_id, new_start, expires_at, status
         FROM pending_proposals WHERE id = $1 FOR UPDATE`,
        [proposalId]
      );
      const p = pRes.rows[0];
      if (!p || p.user_id !== user.id) {
        return { kind: 'result', result: { ok: false, code: 'NOT_FOUND', reply: ur ? 'Yeh confirmation request nahi mili.' : 'This confirmation request was not found.' } };
      }
      if (p.status !== 'PENDING') {
        return { kind: 'result', result: { ok: false, code: 'ALREADY_HANDLED', reply: ur ? 'Yeh request pehle hi confirm ya cancel ho chuki hai.' : 'This request has already been confirmed or cancelled.' } };
      }
      if (new Date(p.expires_at).getTime() <= Date.now()) {
        await client.query(`UPDATE pending_proposals SET status = 'EXPIRED' WHERE id = $1`, [p.id]);
        return { kind: 'result', result: { ok: false, code: 'EXPIRED', reply: ur ? 'Yeh confirmation request expire ho gayi hai. Baraye meharbani dobara request karein.' : 'This confirmation request has expired. Please ask again.' } };
      }

      if (p.action === 'book' || p.action === 'reschedule') {
        const docRes = await client.query<DoctorRow>(
          'SELECT id, name, speciality, working_days, start_time, end_time FROM doctors WHERE id = $1',
          [p.doctor_id]
        );
        const doctor = docRes.rows[0];
        if (!doctor || !p.new_start) {
          await client.query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE id = $1`, [p.id]);
          return { kind: 'result', result: { ok: false, code: 'INVALID', reply: ur ? 'Yeh request ab valid nahi hai.' : 'This request is no longer valid.' } };
        }
        const newK = utcToKarachi(p.new_start);
        const check = validateSlot(doctor, newK.dateStr, newK.timeStr);
        if (!check.ok) {
          await client.query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE id = $1`, [p.id]);
          const reason = reasonForSlotError(check.code, doctor, newK.dateStr, newK.timeStr);
          return { kind: 'result', result: { ok: false, code: 'INVALID', reply: `${reason.en} ${ur ? 'Koi change nahi hua.' : 'Nothing was changed.'}` } };
        }

        if (p.action === 'book') {
          let appointmentId: number;
          try {
            const ins = await client.query<{ id: number }>(
              `INSERT INTO appointments (doctor_id, patient_id, start_at, status, reason)
               VALUES ($1, $2, $3, 'BOOKED', NULL) RETURNING id`,
              [doctor.id, user.id, check.startAt]
            );
            appointmentId = ins.rows[0].id;
          } catch (err) {
            if (isUniqueViolation(err)) throw new SlotTakenError(doctor, newK.dateStr, newK.timeStr);
            throw err;
          }
          await client.query(
            `INSERT INTO change_log (appointment_id, action, old_start, new_start, by_user) VALUES ($1, 'BOOKED', NULL, $2, $3)`,
            [appointmentId, check.startAt, user.id]
          );
          await client.query(`UPDATE pending_proposals SET status = 'CONFIRMED' WHERE id = $1`, [p.id]);
          return {
            kind: 'result',
            result: {
              ok: true,
              code: 'BOOKED',
              reply: ur
                ? `Ho gaya! ${doctor.name} ke saath aap ki appointment ${formatFullDateTime(newK.dateStr, newK.timeStr)} par book ho gayi hai.`
                : `Done! Your appointment with ${doctor.name} is booked for ${formatFullDateTime(newK.dateStr, newK.timeStr)}.`,
            },
          };
        }

        // reschedule
        const aRes = await client.query<ApptRow>(
          `SELECT id, doctor_id, patient_id, start_at, status FROM appointments
           WHERE id = $1 AND patient_id = $2 FOR UPDATE`,
          [p.appointment_id, user.id]
        );
        const appt = aRes.rows[0];
        if (!appt || appt.status !== 'BOOKED') {
          await client.query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE id = $1`, [p.id]);
          return { kind: 'result', result: { ok: false, code: 'INVALID', reply: ur ? 'Yeh appointment ab active nahi hai. Koi change nahi hua.' : 'That appointment is no longer active. Nothing was changed.' } };
        }
        try {
          await client.query(`UPDATE appointments SET start_at = $1 WHERE id = $2`, [check.startAt, appt.id]);
        } catch (err) {
          if (isUniqueViolation(err)) throw new SlotTakenError(doctor, newK.dateStr, newK.timeStr);
          throw err;
        }
        await client.query(
          `INSERT INTO change_log (appointment_id, action, old_start, new_start, by_user) VALUES ($1, 'RESCHEDULED', $2, $3, $4)`,
          [appt.id, appt.start_at, check.startAt, user.id]
        );
        await client.query(`UPDATE pending_proposals SET status = 'CONFIRMED' WHERE id = $1`, [p.id]);
        const oldK = utcToKarachi(appt.start_at);
        return {
          kind: 'result',
          result: {
            ok: true,
            code: 'RESCHEDULED',
            reply: ur
              ? `Ho gaya! ${doctor.name} ke saath aap ki appointment ${formatFullDateTime(oldK.dateStr, oldK.timeStr)} se ${formatFullDateTime(newK.dateStr, newK.timeStr)} par shift ho gayi hai.`
              : `Done! Your appointment with ${doctor.name} has been moved from ${formatFullDateTime(oldK.dateStr, oldK.timeStr)} to ${formatFullDateTime(newK.dateStr, newK.timeStr)}.`,
          },
        };
      }

      // cancel
      const aRes = await client.query<ApptRow>(
        `SELECT a.id, a.doctor_id, a.patient_id, a.start_at, a.status, d.name AS doctor_name
         FROM appointments a JOIN doctors d ON d.id = a.doctor_id
         WHERE a.id = $1 AND a.patient_id = $2 FOR UPDATE OF a`,
        [p.appointment_id, user.id]
      );
      const appt = aRes.rows[0];
      if (!appt || appt.status !== 'BOOKED') {
        await client.query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE id = $1`, [p.id]);
        return { kind: 'result', result: { ok: false, code: 'INVALID', reply: ur ? 'Yeh appointment ab active nahi hai. Koi change nahi hua.' : 'That appointment is no longer active. Nothing was changed.' } };
      }
      await client.query(`UPDATE appointments SET status = 'CANCELLED' WHERE id = $1`, [appt.id]);
      await client.query(
        `INSERT INTO change_log (appointment_id, action, old_start, new_start, by_user) VALUES ($1, 'CANCELLED', $2, NULL, $3)`,
        [appt.id, appt.start_at, user.id]
      );
      await client.query(`UPDATE pending_proposals SET status = 'CONFIRMED' WHERE id = $1`, [p.id]);
      const k = utcToKarachi(appt.start_at);
      return {
        kind: 'result',
        result: {
          ok: true,
          code: 'CANCELLED',
          reply: ur
            ? `Ho gaya! ${appt.doctor_name} ke saath ${formatFullDateTime(k.dateStr, k.timeStr)} wali appointment cancel ho gayi hai.`
            : `Done! Your appointment with ${appt.doctor_name} on ${formatFullDateTime(k.dateStr, k.timeStr)} has been cancelled.`,
        },
      };
    });
    return outcome.result;
  } catch (err) {
    if (err instanceof SlotTakenError) {
      // Unique index rejected the write: someone else booked the slot first. The transaction
      // was rolled back, so nothing changed. Reply clearly + offer real alternatives.
      await query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE id = $1 AND status = 'PENDING'`, [proposalId]);
      const alt = await getAlternatives(err.doctor, err.dateStr, err.timeStr);
      const reason = {
        en: `${err.timeStr} on ${formatFullDate(err.dateStr)} with ${err.doctor.name} is already booked.`,
        ur: `${formatFullDate(err.dateStr)} ko ${err.timeStr} ${err.doctor.name} ke saath already booked hai.`,
      };
      const result = slotFailureResult('slot_taken', reason, alt, lang);
      return { ok: false, code: 'SLOT_TAKEN', reply: (ur ? result.replyUr : result.replyEn) ?? reason.en };
    }
    throw err;
  }
}

/** Cancel a pending proposal: changes nothing in the database (appointments stay as they are). */
export async function cancelProposal(user: SessionUser, proposalId: number, lang: Lang): Promise<ConfirmResult> {
  const ur = lang === 'ur';
  const res = await query<PendingProposalRow>(
    `SELECT id, user_id, action, appointment_id, doctor_id, new_start, expires_at, status
     FROM pending_proposals WHERE id = $1`,
    [proposalId]
  );
  const p = res.rows[0];
  if (!p || p.user_id !== user.id) {
    return { ok: false, code: 'NOT_FOUND', reply: ur ? 'Yeh request nahi mili.' : 'This request was not found.' };
  }
  if (p.status !== 'PENDING') {
    return { ok: false, code: 'ALREADY_HANDLED', reply: ur ? 'Yeh request pehle hi confirm ya cancel ho chuki hai.' : 'This request has already been confirmed or cancelled.' };
  }
  await query(`UPDATE pending_proposals SET status = 'CANCELLED' WHERE id = $1 AND status = 'PENDING'`, [proposalId]);
  return {
    ok: true,
    code: 'CANCELLED',
    reply: ur ? 'Theek hai, cancel kar diya — koi change nahi hua.' : 'Okay, cancelled — nothing was changed.',
  };
}
