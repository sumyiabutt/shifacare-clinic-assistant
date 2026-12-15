import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { query } from '@/lib/db';
import { formatFullDate, formatShortDate, formatWeekday, utcToKarachi } from '@/lib/time';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** The logged-in patient's own appointments (never anyone else's). */
export async function GET() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (user.role !== 'patient') {
    return NextResponse.json({ error: 'Only patients can view their own appointments.' }, { status: 403 });
  }

  try {
    const res = await query<{ id: number; doctor_name: string; speciality: string; start_at: Date; status: string; reason: string | null }>(
      `SELECT a.id, d.name AS doctor_name, d.speciality, a.start_at, a.status, a.reason
       FROM appointments a JOIN doctors d ON d.id = a.doctor_id
       WHERE a.patient_id = $1
       ORDER BY a.start_at ASC, a.id ASC`,
      [user.id]
    );
    const appointments = res.rows.map((r) => {
      const k = utcToKarachi(r.start_at);
      return {
        id: r.id,
        doctor: r.doctor_name,
        speciality: r.speciality,
        date: k.dateStr,
        dateLabel: formatFullDate(k.dateStr),
        shortDate: formatShortDate(k.dateStr),
        weekday: formatWeekday(k.dateStr),
        time: k.timeStr,
        status: r.status,
        reason: r.reason,
      };
    });
    return NextResponse.json({ appointments });
  } catch (err) {
    console.error('[my-appointments]', err);
    return NextResponse.json({ error: 'Could not load your appointments.' }, { status: 500 });
  }
}
