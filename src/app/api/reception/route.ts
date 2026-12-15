import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { listDoctors } from '@/lib/availability';
import { query } from '@/lib/db';
import { formatFullDate, formatShortDate, formatShortDateTime, formatWeekday, utcToKarachi } from '@/lib/time';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Reception only: every appointment, the change history, and the doctors list. */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (user.role !== 'reception') {
    return NextResponse.json({ error: 'Reception access only.' }, { status: 403 });
  }

  try {
    const [apptsRes, changesRes, doctors] = await Promise.all([
      query<{
        id: number;
        doctor_id: number;
        doctor_name: string;
        patient_name: string;
        patient_email: string;
        start_at: Date;
        status: string;
        reason: string | null;
      }>(
        `SELECT a.id, a.doctor_id, d.name AS doctor_name, u.name AS patient_name, u.email AS patient_email,
                a.start_at, a.status, a.reason
         FROM appointments a
         JOIN doctors d ON d.id = a.doctor_id
         JOIN users u ON u.id = a.patient_id
         ORDER BY a.start_at ASC, a.id ASC`
      ),
      query<{
        id: number;
        action: string;
        old_start: Date | null;
        new_start: Date | null;
        created_at: Date;
        by_name: string | null;
        by_role: string | null;
        patient_name: string | null;
        doctor_name: string | null;
      }>(
        `SELECT c.id, c.action, c.old_start, c.new_start, c.created_at,
                u.name AS by_name, u.role AS by_role, p.name AS patient_name, d.name AS doctor_name
         FROM change_log c
         LEFT JOIN users u ON u.id = c.by_user
         LEFT JOIN appointments a ON a.id = c.appointment_id
         LEFT JOIN users p ON p.id = a.patient_id
         LEFT JOIN doctors d ON d.id = a.doctor_id
         ORDER BY c.id DESC
         LIMIT 100`
      ),
      listDoctors(),
    ]);

    const appointments = apptsRes.rows.map((r) => {
      const k = utcToKarachi(r.start_at);
      return {
        id: r.id,
        doctorId: r.doctor_id,
        doctorName: r.doctor_name,
        patientName: r.patient_name,
        patientEmail: r.patient_email,
        date: k.dateStr,
        shortDate: formatShortDate(k.dateStr),
        dateLabel: formatFullDate(k.dateStr),
        weekday: formatWeekday(k.dateStr),
        time: k.timeStr,
        status: r.status,
        reason: r.reason,
      };
    });

    const changes = changesRes.rows.map((c) => ({
      id: c.id,
      action: c.action,
      oldLabel: c.old_start ? formatShortDateTime(c.old_start) : null,
      newLabel: c.new_start ? formatShortDateTime(c.new_start) : null,
      atLabel: formatShortDateTime(c.created_at),
      byName: c.by_name,
      byRole: c.by_role,
      patientName: c.patient_name,
      doctorName: c.doctor_name,
    }));

    return NextResponse.json({
      appointments,
      changes,
      doctors: doctors.map((d) => ({ id: d.id, name: d.name, speciality: d.speciality })),
    });
  } catch (err) {
    console.error('[reception]', err);
    return NextResponse.json({ error: 'Could not load the reception data.' }, { status: 500 });
  }
}
