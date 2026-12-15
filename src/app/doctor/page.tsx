import { redirect } from 'next/navigation';
import TopBar from '@/components/TopBar';
import Greeting from '@/components/Greeting';
import { getSessionUser, redirectPathForRole } from '@/lib/auth';
import { clinicDateLabel } from '@/lib/clinic';
import { ensureSchema, query } from '@/lib/db';
import { formatShortDate, formatWeekday, utcToKarachi } from '@/lib/time';

export const dynamic = 'force-dynamic';

interface Row {
  id: number;
  patient_name: string;
  start_at: Date;
  status: string;
  reason: string | null;
}

export default async function DoctorPage() {
  const user = await getSessionUser();
  if (!user) redirect('/login');
  if (user.role !== 'doctor') redirect(redirectPathForRole(user.role));

  let rows: Row[] = [];
  let loadError = false;
  try {
    await ensureSchema();
    const res = await query<Row>(
      `SELECT a.id, u.name AS patient_name, a.start_at, a.status, a.reason
       FROM appointments a JOIN users u ON u.id = a.patient_id
       WHERE a.doctor_id = $1
       ORDER BY a.start_at ASC, a.id ASC`,
      [user.doctor_id]
    );
    rows = res.rows;
  } catch (err) {
    console.error('[doctor page]', err);
    loadError = true;
  }

  return (
    <>
      <TopBar userName={user.name} roleLabel="Doctor" clinicDateLabel={clinicDateLabel()} />
      <main className="page">
        <div style={{ marginBottom: 14 }}>
          <h1 className="page-title">
            <Greeting name={user.name} />
          </h1>
          <p className="page-sub">{user.name} — my schedule · Read-only list of appointments booked with you.</p>
        </div>
        <section className="card doctor-card">
          {loadError && <div className="empty">Could not load your schedule right now. Please refresh the page.</div>}
          {!loadError && rows.length === 0 && <div className="empty">No appointments booked with you yet.</div>}
          {!loadError && rows.length > 0 && (
            <div className="table-wrap">
              <table className="appts">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Status</th>
                    <th>Note</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    const k = utcToKarachi(r.start_at);
                    return (
                      <tr key={r.id} className={r.status === 'CANCELLED' ? 'row-cancelled' : undefined}>
                        <td>
                          <div className="cell-main">{r.patient_name}</div>
                        </td>
                        <td>
                          <div className="cell-main">{formatShortDate(k.dateStr)}</div>
                          <div className="cell-sub">{formatWeekday(k.dateStr)}</div>
                        </td>
                        <td>
                          <span className="time-chip">{k.timeStr}</span>
                        </td>
                        <td>
                          <span className={r.status === 'BOOKED' ? 'status-pill booked' : 'status-pill cancelled'}>{r.status}</span>
                        </td>
                        <td>
                          <span className="cell-sub">{r.reason || '—'}</span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>
    </>
  );
}
