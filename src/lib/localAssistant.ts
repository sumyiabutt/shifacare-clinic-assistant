// Built-in rule-based assistant, used when no AI provider is available (no key, quota, timeout).
//
// It understands the common English / Roman Urdu requests, then calls the SAME backend tools as
// the AI (executeTool → propose_change), so slot validation, confirmation cards and database
// rules stay exactly the same. Nothing here can book, move or cancel without the patient's Confirm.

import type { SessionUser } from './auth';
import { getAlternatives, getFreeSlotsForDate, listDoctors, resolveDoctor, type Alternatives } from './availability';
import { CLINIC_TODAY } from './clinic';
import { detectLang, pickLang, type Lang } from './lang';
import type { ProposalCard, ToolResult } from './proposals';
import { doctorWorksOn, isClinicClosed, lastSlotTime, workingDaysLabel, type DoctorRow } from './scheduling';
import { WEEKDAYS, addDays, formatFullDate, formatWeekday, pad2, parseTimeStr, weekdayOf } from './time';
import { executeTool } from './tools';

export interface LocalAssistantResult {
  reply: string;
  proposal: ProposalCard | null;
}

// ---------------------------------------------------------------------------
// Text parsing (exported for the pure logic tests)
// ---------------------------------------------------------------------------

function lower(raw: string): string {
  return raw.toLowerCase().replace(/[’']/g, '');
}

function normalize(raw: string): string {
  return lower(raw).replace(/[^a-z0-9:\s-]/g, ' ').replace(/\s+/g, ' ').trim();
}

const MONTH_WORDS: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const MONTH_RE = 'jan[a-z]*|feb[a-z]*|mar[a-z]*|apr[a-z]*|may[a-z]*|jun[a-z]*|jul[a-z]*|aug[a-z]*|sep[a-z]*|oct[a-z]*|nov[a-z]*|dec[a-z]*';

// Roman Urdu / Urdu weekday names → JS weekday number (0 = Sunday ... 6 = Saturday)
const WEEKDAY_ALIASES: Record<string, number> = {
  itwar: 0, itwaar: 0, اتوار: 0,
  peer: 1, pir: 1, somwar: 1, پیر: 1,
  mangal: 2, mangl: 2, منگل: 2,
  budh: 3, bud: 3, بدھ: 3,
  jumeraat: 4, jumerat: 4, jumairat: 4, جمعرات: 4,
  jumma: 5, juma: 5, جمعہ: 5,
  hafta: 6, haftay: 6, ہفتہ: 6,
};

function validDate(y: number, mo: number, d: number): string | null {
  if (![y, mo, d].every(Number.isInteger)) return null;
  if (y < 2000 || y > 2100 || mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${y}-${pad2(mo)}-${pad2(d)}`;
}

function weekdayFromWord(word: string): number | null {
  const w = word.toLowerCase();
  if (WEEKDAY_ALIASES[w] !== undefined) return WEEKDAY_ALIASES[w];
  if (w.length < 3) return null;
  const idx = WEEKDAYS.findIndex((d) => d.toLowerCase() === w || d.toLowerCase().startsWith(w));
  return idx >= 0 ? idx : null;
}

/** All dates mentioned in a message, in the order they appear. */
export function findDates(raw: string): string[] {
  const text = lower(raw);
  const hits: { date: string; index: number }[] = [];
  const push = (date: string | null, index: number | undefined) => {
    if (date) hits.push({ date, index: index ?? 0 });
  };
  const thisYear = Number(CLINIC_TODAY.slice(0, 4));

  // 2026-12-18
  for (const m of text.matchAll(/\b(\d{4})-(\d{2})-(\d{2})\b/g)) {
    push(validDate(Number(m[1]), Number(m[2]), Number(m[3])), m.index);
  }
  // 18 December / 18 Dec 2026
  for (const m of text.matchAll(new RegExp(`\\b(\\d{1,2})\\s+(${MONTH_RE})(?:\\s+(\\d{4}))?\\b`, 'g'))) {
    const mi = MONTH_WORDS[m[2].slice(0, 3)];
    push(validDate(m[3] ? Number(m[3]) : thisYear, mi, Number(m[1])), m.index);
  }
  // December 18 / December 18, 2026
  for (const m of text.matchAll(new RegExp(`\\b(${MONTH_RE})\\s+(\\d{1,2})(?:\\s+(\\d{4}))?\\b`, 'g'))) {
    const mi = MONTH_WORDS[m[1].slice(0, 3)];
    push(validDate(m[3] ? Number(m[3]) : thisYear, mi, Number(m[2])), m.index);
  }
  // 18/12 or 18-12-2026
  for (const m of text.matchAll(/\b(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2,4}))?\b/g)) {
    const y = m[3] ? (m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])) : thisYear;
    push(validDate(y, Number(m[2]), Number(m[1])), m.index);
  }
  // today / tomorrow / day after tomorrow
  for (const m of text.matchAll(/\b(today|aaj|tomorrow|tommorow|kal|parson|parso|parsun)\b|آج|کل|پرسوں/g)) {
    const w = m[0];
    const offset = w === 'today' || w === 'aaj' || w === 'آج' ? 0 : w === 'tomorrow' || w === 'tommorow' || w === 'kal' || w === 'کل' ? 1 : 2;
    push(addDays(CLINIC_TODAY, offset), m.index);
  }
  // weekday names → the nearest upcoming such day ("next Monday" = the one after)
  const wdRe = new RegExp(
    '\\b(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues?|wed|thu(?:rs?)?|fri|sat)\\b|\\b(itwar|itwaar|peer|pir|somwar|mangal|mangl|budh|bud|jumeraat|jumerat|jumairat|jumma|juma|hafta|haftay)\\b|(اتوار|پیر|منگل|بدھ|جمعرات|جمعہ|ہفتہ)',
    'g'
  );
  for (const m of text.matchAll(wdRe)) {
    const wd = weekdayFromWord(m[0]);
    if (wd === null) continue;
    const before = text.slice(Math.max(0, (m.index ?? 0) - 8), m.index ?? 0);
    let delta = (wd - weekdayOf(CLINIC_TODAY) + 7) % 7;
    if (delta === 0 && /\bnext\b/.test(before)) delta = 7;
    push(addDays(CLINIC_TODAY, delta), m.index);
  }

  hits.sort((a, b) => a.index - b.index);
  return hits.map((h) => h.date);
}

function stripDateParts(text: string): string {
  return text
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, ' ')
    .replace(new RegExp(`\\b\\d{1,2}\\s+(?:${MONTH_RE})(?:\\s+\\d{4})?\\b`, 'g'), ' ')
    .replace(new RegExp(`\\b(?:${MONTH_RE})\\s+\\d{1,2}(?:\\s+\\d{4})?\\b`, 'g'), ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?\b/g, ' ');
}

/** Time mentioned in a message as 24-hour "HH:MM", or null. */
export function findTime(raw: string): string | null {
  const text = stripDateParts(lower(raw).replace(/\./g, ' ')).replace(/\s+/g, ' ');

  // "4 pm", "4:30pm", "11 am"
  let m = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/.exec(text);
  if (m) return parseTimeStr(`${m[1]}:${m[2] ?? '00'} ${m[3]}`);

  // "4 baje", "11:30 baje" — the clinic only runs in daytime, so 1–7 without am/pm means afternoon
  m = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(?:baje|bje|bajay|baj)\b/.exec(text);
  if (m) {
    const hour = Number(m[1]);
    const h24 = hour <= 7 ? hour + 12 : hour;
    return `${pad2(h24)}:${m[2] ?? '00'}`;
  }
  // Urdu script: "4 بجے"
  m = /(\d{1,2})(?::(\d{2}))?\s*بجے/.exec(raw);
  if (m) {
    const hour = Number(m[1]);
    const h24 = hour <= 7 ? hour + 12 : hour;
    if (h24 <= 23) return `${pad2(h24)}:${m[2] ?? '00'}`;
  }

  // "11:30", "16:00"
  m = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (m) return `${pad2(Number(m[1]))}:${m[2]}`;

  // "at 11", "at 4" (after date numbers are removed)
  m = /\b(?:at|on|@)\s+([01]?\d|2[0-3])\b/.exec(text);
  if (m) {
    const hour = Number(m[1]);
    const h24 = hour >= 1 && hour <= 7 ? hour + 12 : hour;
    return `${pad2(h24)}:00`;
  }
  return null;
}

const SAME_TIME_RE = /\b(same\s+(time|waqt|slot)|usi\s+waqt|wahi\s+(time|waqt|slot))\b/;

export interface ParsedRequest {
  dates: string[];
  dateStr: string | null;
  timeStr: string | null;
  sameTime: boolean;
}

export function parseRequest(raw: string): ParsedRequest {
  const dates = findDates(raw);
  const sameTime = SAME_TIME_RE.test(normalize(raw));
  return {
    dates,
    // When a message mentions two days ("parson busy hoon, Friday kar do") the last one is the target day.
    dateStr: dates.length ? dates[dates.length - 1] : null,
    timeStr: sameTime ? null : findTime(raw),
    sameTime,
  };
}

// ---------------------------------------------------------------------------
// Reply templates
// ---------------------------------------------------------------------------

function unknownReply(lang: Lang): string {
  return pickLang(
    lang,
    'I can help with ShifaCare appointments. Try:\n• "What doctors are available?"\n• "Is Dr. Kashif free tomorrow?"\n• "Book me with the dentist on Wednesday at 4 PM"\n• "What appointments do I have?"\n• "Move my appointment to Friday, same time"\n• "Cancel my appointment"',
    'Main ShifaCare appointments mein madad kar sakta hoon. Misal:\n• "What doctors are available?"\n• "Is Dr. Kashif free tomorrow?"\n• "Book me with the dentist on Wednesday at 4 PM"\n• "What appointments do I have?"\n• "Move my appointment to Friday, same time"\n• "Cancel my appointment"'
  );
}

function greetingReply(lang: Lang): string {
  const today = formatFullDate(CLINIC_TODAY);
  return pickLang(
    lang,
    `Hello! I am the ShifaCare appointment assistant. Clinic date today is ${today}.\nI can show the doctors and their timings, check free slots, book an appointment, and show, move or cancel your appointments.\nFor example: "Book me with the dentist on Wednesday at 4 PM".`,
    `Assalam-o-Alaikum! Main ShifaCare appointment assistant hoon. Clinic ka aaj ka din ${today} hai.\nMain doctors aur un ki timings, free slots, booking, aur aap ki appointments dikhane, move ya cancel karne mein madad kar sakta hoon.\nMisal: "Book me with the dentist on Wednesday at 4 PM".`
  );
}

function altLines(alt: Alternatives, lang: Lang): string[] {
  if (!alt.nextDays.length) return [];
  const lines = [pickLang(lang, 'Next available days:', 'Agle available din:')];
  for (const day of alt.nextDays) lines.push(`• ${formatFullDate(day.date)}: ${day.slots.map((s) => s.time).join(', ')}`);
  return lines;
}

function doctorDaysReply(doctor: DoctorRow, alt: Alternatives, lang: Lang): string {
  return [
    pickLang(
      lang,
      `${doctor.name} (${doctor.speciality}) works ${workingDaysLabel(doctor)}, ${doctor.start_time}–${doctor.end_time} (last slot ${lastSlotTime(doctor)}).`,
      `${doctor.name} (${doctor.speciality}) ${workingDaysLabel(doctor)} ko available hain, ${doctor.start_time}–${doctor.end_time} (aakhri slot ${lastSlotTime(doctor)}).`
    ),
    ...altLines(alt, lang),
    pickLang(lang, 'Which day and time should I check for you?', 'Aap ke liye kaunsa din aur time check karoon?'),
  ].join('\n');
}

async function doctorsReply(lang: Lang): Promise<string> {
  const docs = await listDoctors();
  const lines = docs.map(
    (d) => `• ${d.name} — ${d.speciality}\n  ${workingDaysLabel(d)}, ${d.start_time}–${d.end_time} (last slot ${lastSlotTime(d)})`
  );
  return [
    pickLang(lang, 'Our doctors:', 'Hamare doctors:'),
    ...lines,
    pickLang(
      lang,
      'Tell me the doctor, day and time — for example "Book me with Dr. Nadia on Friday at 11".',
      'Doctor, din aur time batayein — misal: "Book Dr. Nadia on Friday at 11".'
    ),
  ].join('\n');
}

interface ApptInfo {
  appointment_id: number;
  doctor: string;
  speciality: string;
  date: string;
  full_date: string;
  weekday: string;
  time: string;
  status: string;
}

async function bookedAppointments(user: SessionUser, lang: Lang): Promise<ApptInfo[]> {
  const res = await executeTool('get_my_appointments', {}, user, lang);
  const list = (res.appointments as ApptInfo[] | undefined) ?? [];
  return list.filter((a) => a.status === 'BOOKED');
}

function appointmentsReply(booked: ApptInfo[], lang: Lang): string {
  if (!booked.length) {
    return pickLang(
      lang,
      "You don't have any booked appointments right now. Tell me the doctor and day you prefer and I can book one for you.",
      'Aap ki koi booked appointment nahi hai. Doctor aur din batayein, main book karne mein madad kar deta hoon.'
    );
  }
  const lines = booked.map((a) => `• ${a.full_date} at ${a.time} — ${a.doctor} (${a.speciality})`);
  return [
    pickLang(lang, 'Your booked appointments:', 'Aap ki booked appointments:'),
    ...lines,
    pickLang(lang, 'You can ask me to move or cancel one of them.', 'Aap inhein move ya cancel karne ke liye keh sakte hain.'),
  ].join('\n');
}

function whichAppointmentReply(booked: ApptInfo[], lang: Lang): string {
  const lines = booked.map((a) => `• ${a.full_date} at ${a.time} — ${a.doctor}`);
  return [
    pickLang(lang, 'You have more than one booked appointment. Which one do you mean?', 'Aap ki ek se zyada booked appointments hain. Aap kis wali ki baat kar rahe hain?'),
    ...lines,
  ].join('\n');
}

function fromToolResult(result: ToolResult, lang: Lang): LocalAssistantResult {
  if (result.final) {
    const reply = (lang === 'ur' ? result.replyUr : result.replyEn) ?? result.replyEn ?? result.replyUr ?? '';
    return { reply, proposal: result.proposal ?? null };
  }
  if (result.error === 'multiple_appointments') {
    const appts = (result.appointments as { full_date: string; time: string; doctor: string }[] | undefined) ?? [];
    const lines = appts.map((a) => `• ${a.full_date} at ${a.time} — ${a.doctor}`);
    return {
      reply: [
        pickLang(lang, 'You have more than one booked appointment. Which one do you mean?', 'Aap ki ek se zyada booked appointments hain. Aap kis wali ki baat kar rahe hain?'),
        ...lines,
      ].join('\n'),
      proposal: null,
    };
  }
  return { reply: unknownReply(lang), proposal: null };
}

// ---------------------------------------------------------------------------
// Availability reply (same backend rules as the get_available_slots tool)
// ---------------------------------------------------------------------------

async function availabilityReply(doctor: DoctorRow, dateStr: string | null, lang: Lang): Promise<string> {
  if (!dateStr) {
    const alt = await getAlternatives(doctor, null, null);
    return doctorDaysReply(doctor, alt, lang);
  }
  const day = formatWeekday(dateStr);
  if (isClinicClosed(dateStr)) {
    const alt = await getAlternatives(doctor, dateStr, null);
    return [
      pickLang(lang, `The clinic is closed on ${day}s (closed every Saturday and Sunday).`, `${day} ko clinic band hoti hai (Saturday aur Sunday band).`),
      ...altLines(alt, lang),
      pickLang(lang, 'Which day and time should I check for you?', 'Aap ke liye kaunsa din aur time check karoon?'),
    ].join('\n');
  }
  if (!doctorWorksOn(doctor, dateStr)) {
    const alt = await getAlternatives(doctor, dateStr, null);
    return [
      pickLang(
        lang,
        `${doctor.name} does not work on ${day}s. ${doctor.name} works ${workingDaysLabel(doctor)}.`,
        `${doctor.name} ${day} ko nahi baithte. ${doctor.name} ${workingDaysLabel(doctor)} ko available hain.`
      ),
      ...altLines(alt, lang),
      pickLang(lang, 'Which day and time should I check for you?', 'Aap ke liye kaunsa din aur time check karoon?'),
    ].join('\n');
  }
  const free = await getFreeSlotsForDate(doctor, dateStr);
  if (!free.slots.length) {
    const alt = await getAlternatives(doctor, dateStr, null);
    return [
      pickLang(
        lang,
        `No free slots are left with ${doctor.name} on ${formatFullDate(dateStr)}.`,
        `${formatFullDate(dateStr)} ko ${doctor.name} ke paas koi free slot nahi bacha.`
      ),
      ...altLines(alt, lang),
      pickLang(lang, 'Which day and time should I check for you?', 'Aap ke liye kaunsa din aur time check karoon?'),
    ].join('\n');
  }
  return [
    pickLang(
      lang,
      `Free slots with ${doctor.name} on ${formatFullDate(dateStr)}: ${free.slots.join(', ')}.`,
      `${formatFullDate(dateStr)} ko ${doctor.name} ke free slots: ${free.slots.join(', ')}.`
    ),
    pickLang(
      lang,
      'Which time works for you? Tell me the time and I will prepare it for your confirmation.',
      'Kaunsa time theek hai? Time batayein, main confirmation ke liye tayyar kar deta hoon.'
    ),
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Follow-up context: the patient picks a slot offered in the previous reply
// ---------------------------------------------------------------------------

function lastAssistantMessage(history: { role: 'user' | 'assistant'; content: string }[]): string | null {
  // The last assistant message before the current user message.
  let seenUser = false;
  for (let i = history.length - 1; i >= 0; i--) {
    const m = history[i];
    if (m.role === 'user') {
      if (seenUser) break;
      seenUser = true;
      continue;
    }
    if (seenUser) return m.content;
  }
  return null;
}

async function slotPickFromPrevious(
  history: { role: 'user' | 'assistant'; content: string }[],
  dateStr: string | null,
  timeStr: string | null,
  user: SessionUser,
  lang: Lang,
  onStatus: (text: string) => void | Promise<void>
): Promise<LocalAssistantResult | null> {
  const prev = lastAssistantMessage(history);
  if (!prev) return null;
  const resolved = await resolveDoctor(prev);
  if (!resolved.doctor) return null;
  const doctor = resolved.doctor;

  let date = dateStr;
  if (!date && timeStr) {
    // Pick the date printed on the line that offers this time (offered alternatives are one day per line).
    const lines = prev.split('\n');
    const lineIdx = lines.findIndex((l) => l.includes(timeStr));
    if (lineIdx >= 0) {
      const sameLine = findDates(lines[lineIdx]);
      if (sameLine.length) date = sameLine[0];
      for (let i = lineIdx - 1; i >= 0 && !date; i--) {
        const d = findDates(lines[i]);
        if (d.length) date = d[d.length - 1];
      }
    }
  }
  if (!date) {
    const all = findDates(prev);
    if (all.length === 1) date = all[0];
  }
  if (!date || !timeStr) return null;

  await onStatus(
    pickLang(lang, `Checking ${doctor.name}'s availability on ${formatFullDate(date)}...`, `${formatFullDate(date)} ko ${doctor.name} ka slot check kar raha hoon...`)
  );
  const result = await executeTool('propose_change', { action: 'book', doctor: doctor.name, date, time: timeStr }, user, lang);
  return fromToolResult(result, lang);
}

// ---------------------------------------------------------------------------
// Main entry point
// ---------------------------------------------------------------------------

const GREETING_RE = /^(hi|hello|hey|salam|salaam|assalam|assalamualaikum|aoa|adaab|hola|assalam o alaikum|good (morning|afternoon|evening)|thanks|thank you|shukriya|ok|okay|help|madad)\b/;
const BOOK_RE = /\b(book|booking|reserve|appointment chahiye|appointment lena|appointment leni)\b/;
const CANCEL_RE = /\b(cancel|cancelled|canceled|cancle|radd|khatam|mansookh)\b|کینسل|منسوخ/;
const MOVE_RE = /\b(move|reschedule|resched|shift|change|postpone|prepone|badal\w*|badlo|badla)\b|بدل/;
const KAR_DO_RE = /\bkar\s*(do|dein|den|de)\b|کر\s*دو/;
const APPT_RE = /\b(appointments?|bookings?|visits?)\b/;
const SAME_REF_RE = /\b(my|meri|mera|apni|mine)\b/;
const LIST_ASK_RE = /\b(what|which|show|list|tell|see|check|kya|konsi|kaunsi|batao|dikhao|do i have|i have|meri|mera|my|any)\b/;
const AVAIL_RE = /\b(free|available|availability|slots?|khali|khaali|dastyab|timings?|hours|schedule|open|kab)\b/;
const DOCTOR_LIST_ASK_RE = /\b(what|which|who|list|show|tell|any|all|available|hain|kaun|kon|konsay|kaunsay|batao|dikhao|have)\b/;
const PICK_ACK_RE = /\b(fine|works|ok|okay|theek|thik|chalega|sahi|yes|haan|book it|book kardo|book kar do)\b/;

export async function runLocalAssistant(params: {
  user: SessionUser;
  history: { role: 'user' | 'assistant'; content: string }[];
  lang: Lang;
  onStatus: (text: string) => void | Promise<void>;
}): Promise<LocalAssistantResult> {
  const { user, history, onStatus } = params;
  const lastUser = [...history].reverse().find((m) => m.role === 'user');
  const raw = (lastUser?.content ?? '').trim();
  const lang: Lang = detectLang(raw) === 'ur' ? 'ur' : params.lang;
  if (!raw) return { reply: unknownReply(lang), proposal: null };

  const n = normalize(raw);
  const { dates: mentionedDates, dateStr, timeStr, sameTime } = parseRequest(raw);
  // Earlier days mentioned in the same message ("parson busy hoon, Friday kar do") describe the
  // appointment the patient wants to move, not the new day.
  const oldDates = dateStr ? mentionedDates.filter((d) => d !== dateStr) : mentionedDates;
  // Generic words like "doctor" would otherwise fuzzy-match a speciality ("family doctor").
  const resolved = await resolveDoctor(raw.replace(/\bdoctors?\b/gi, ' ').replace(/\bdr\b\.?/gi, ' '));
  const doctor = resolved.doctor;
  const doctorMentioned = doctor !== null || resolved.candidates.length > 0;

  const isCancel = CANCEL_RE.test(n) || CANCEL_RE.test(raw);
  const isMove = MOVE_RE.test(n) || MOVE_RE.test(raw);
  const isBook = BOOK_RE.test(n);
  const isApptWord = APPT_RE.test(n);
  const isAvail = AVAIL_RE.test(n);
  const isDoctorListAsk = /\bdoctors?\b/.test(n) && DOCTOR_LIST_ASK_RE.test(n);

  const hasTask = isCancel || isMove || isBook || isApptWord || isAvail || doctorMentioned || dateStr !== null || timeStr !== null;

  // 1. Greeting / help
  if (!hasTask && GREETING_RE.test(n)) return { reply: greetingReply(lang), proposal: null };

  // 2. Cancel ("cancel my appointment", "appointment cancel kar do")
  if (isCancel && !isMove) {
    await onStatus(pickLang(lang, 'Looking up your appointments...', 'Aap ki appointments dekh raha hoon...'));
    const booked = await bookedAppointments(user, lang);
    if (!booked.length) {
      return fromToolResult(await executeTool('propose_change', { action: 'cancel' }, user, lang), lang);
    }
    let target: ApptInfo | null = booked.length === 1 ? booked[0] : null;
    if (!target && doctor) {
      const byDoctor = booked.filter((a) => a.doctor === doctor.name);
      if (byDoctor.length === 1) target = byDoctor[0];
    }
    if (!target) {
      const wantedDates = oldDates.length ? oldDates : dateStr ? [dateStr] : [];
      const byDate = booked.filter((a) => wantedDates.includes(a.date));
      if (byDate.length === 1) target = byDate[0];
    }
    if (!target) return { reply: whichAppointmentReply(booked, lang), proposal: null };

    await onStatus(pickLang(lang, 'Preparing your cancellation request...', 'Aap ki cancellation request tayyar kar raha hoon...'));
    return fromToolResult(
      await executeTool('propose_change', { action: 'cancel', appointment_id: target.appointment_id }, user, lang),
      lang
    );
  }

  // 3. Reschedule ("move my appointment to Friday, same time" / "parson busy hoon, Friday kar do")
  const implicitMove = dateStr !== null && (KAR_DO_RE.test(n) || KAR_DO_RE.test(raw)) && !isBook && !doctorMentioned;
  if (isMove || implicitMove) {
    await onStatus(pickLang(lang, 'Looking up your appointments...', 'Aap ki appointments dekh raha hoon...'));
    const booked = await bookedAppointments(user, lang);
    if (!booked.length) {
      return fromToolResult(
        await executeTool('propose_change', { action: 'reschedule', date: dateStr ?? '', time: timeStr ?? '' }, user, lang),
        lang
      );
    }
    let appt: ApptInfo | null = booked.length === 1 ? booked[0] : null;
    if (!appt && doctor) {
      const byDoctor = booked.filter((a) => a.doctor === doctor.name);
      if (byDoctor.length === 1) appt = byDoctor[0];
    }
    if (!appt && oldDates.length) {
      const byOldDate = booked.filter((a) => oldDates.includes(a.date));
      if (byOldDate.length === 1) appt = byOldDate[0];
    }
    if (!appt) return { reply: whichAppointmentReply(booked, lang), proposal: null };
    if (!dateStr) {
      return {
        reply: pickLang(
          lang,
          `Your appointment is with ${appt.doctor} on ${appt.full_date} at ${appt.time}. Which day should I move it to?`,
          `Aap ki appointment ${appt.doctor} ke saath ${appt.full_date} ko ${appt.time} par hai. Kis din shift karni hai?`
        ),
        proposal: null,
      };
    }
    // No new time given (or "same time") → keep the appointment's current time.
    const newTime = timeStr ?? appt.time;
    await onStatus(
      pickLang(lang, `Checking ${appt.doctor}'s availability on ${formatFullDate(dateStr)}...`, `${formatFullDate(dateStr)} ko ${appt.doctor} ka slot check kar raha hoon...`)
    );
    return fromToolResult(
      await executeTool(
        'propose_change',
        { action: 'reschedule', appointment_id: appt.appointment_id, date: dateStr, time: newTime },
        user,
        lang
      ),
      lang
    );
  }

  // 4. "What doctors are available?"
  if (isDoctorListAsk && !isBook && !doctorMentioned) {
    await onStatus(pickLang(lang, 'Fetching the doctors and their schedules...', 'Doctors aur un ki timings dekh raha hoon...'));
    return { reply: await doctorsReply(lang), proposal: null };
  }

  // 5. "What appointments do I have?" (pure question — no date to move to)
  if (isApptWord && LIST_ASK_RE.test(n) && !dateStr && !timeStr) {
    await onStatus(pickLang(lang, 'Looking up your appointments...', 'Aap ki appointments dekh raha hoon...'));
    return { reply: appointmentsReply(await bookedAppointments(user, lang), lang), proposal: null };
  }

  // 6. Availability question ("Is Dr. Kashif free tomorrow?" / "dentist ke free slots")
  if (isAvail && !isBook && !isMove) {
    if (!doctor) {
      if (resolved.candidates.length > 1) {
        return {
          reply: pickLang(
            lang,
            `Which doctor do you mean: ${resolved.candidates.map((c) => c.name).join(' or ')}?`,
            `Aap kis doctor ki baat kar rahe hain: ${resolved.candidates.map((c) => c.name).join(' ya ')}?`
          ),
          proposal: null,
        };
      }
      await onStatus(pickLang(lang, 'Fetching the doctors and their schedules...', 'Doctors aur un ki timings dekh raha hoon...'));
      return { reply: await doctorsReply(lang), proposal: null };
    }
    await onStatus(
      dateStr
        ? pickLang(lang, `Checking ${doctor.name}'s availability on ${formatFullDate(dateStr)}...`, `${formatFullDate(dateStr)} ko ${doctor.name} ka slot check kar raha hoon...`)
        : pickLang(lang, "Fetching the doctor's schedule...", 'Doctor ka schedule dekh raha hoon...')
    );
    return { reply: await availabilityReply(doctor, dateStr, lang), proposal: null };
  }

  // 7. Book ("Book me with the dentist on Wednesday at 4 PM" / "Book Dr. Nadia on Friday at 11")
  const wantsBook =
    isBook ||
    (!isMove &&
      (!doctorMentioned || dateStr !== null || timeStr !== null) &&
      /\b(chahiye|chahye|chaiye|lena|leni|milna|milni|karwana)\b/.test(n) &&
      (doctorMentioned || dateStr !== null || timeStr !== null || isApptWord)) ||
    (doctorMentioned && (dateStr !== null || timeStr !== null) && !isAvail);

  if (wantsBook && !isMove) {
    if (!doctor) {
      if (resolved.candidates.length > 1) {
        return {
          reply: pickLang(
            lang,
            `Which doctor do you mean: ${resolved.candidates.map((c) => c.name).join(' or ')}?`,
            `Aap kis doctor ki baat kar rahe hain: ${resolved.candidates.map((c) => c.name).join(' ya ')}?`
          ),
          proposal: null,
        };
      }
      // Maybe the patient is picking a slot we offered in the previous message.
      const picked = await slotPickFromPrevious(history, dateStr, timeStr, user, lang, onStatus);
      if (picked) return picked;
      await onStatus(pickLang(lang, 'Fetching the doctors and their schedules...', 'Doctors aur un ki timings dekh raha hoon...'));
      return { reply: await doctorsReply(lang), proposal: null };
    }
    if (!dateStr) {
      await onStatus(pickLang(lang, "Fetching the doctor's schedule...", 'Doctor ka schedule dekh raha hoon...'));
      return { reply: await availabilityReply(doctor, null, lang), proposal: null };
    }
    if (!timeStr) {
      await onStatus(
        pickLang(lang, `Checking ${doctor.name}'s availability on ${formatFullDate(dateStr)}...`, `${formatFullDate(dateStr)} ko ${doctor.name} ka slot check kar raha hoon...`)
      );
      return { reply: await availabilityReply(doctor, dateStr, lang), proposal: null };
    }
    await onStatus(
      pickLang(lang, `Checking ${doctor.name}'s availability on ${formatFullDate(dateStr)}...`, `${formatFullDate(dateStr)} ko ${doctor.name} ka slot check kar raha hoon...`)
    );
    return fromToolResult(
      await executeTool('propose_change', { action: 'book', doctor: doctor.name, date: dateStr, time: timeStr }, user, lang),
      lang
    );
  }

  // 8. "11:30 is fine" / "book 11:30" — a time (and maybe "ok") with no doctor: offer from the last reply
  if ((timeStr || (sameTime && PICK_ACK_RE.test(n))) && !doctorMentioned) {
    const picked = await slotPickFromPrevious(history, dateStr, timeStr, user, lang, onStatus);
    if (picked) return picked;
  }

  return { reply: unknownReply(lang), proposal: null };
}
