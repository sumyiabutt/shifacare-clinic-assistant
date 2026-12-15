'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import TopBar from '@/components/TopBar';
import Greeting from '@/components/Greeting';

interface ReceptionAppt {
  id: number;
  doctorId: number;
  doctorName: string;
  patientName: string;
  patientEmail: string;
  date: string;
  shortDate: string;
  dateLabel: string;
  weekday: string;
  time: string;
  status: 'BOOKED' | 'CANCELLED';
  reason: string | null;
}

interface ReceptionChange {
  id: number;
  action: string;
  oldLabel: string | null;
  newLabel: string | null;
  atLabel: string;
  byName: string | null;
  byRole: string | null;
  patientName: string | null;
  doctorName: string | null;
}

interface ReceptionDoctor {
  id: number;
  name: string;
  speciality: string;
}

interface ReceptionData {
  appointments: ReceptionAppt[];
  changes: ReceptionChange[];
  doctors: ReceptionDoctor[];
}

type ResetState = 'idle' | 'confirm' | 'working' | 'done';

function changeTitle(c: ReceptionChange): string {
  if (c.action === 'RESCHEDULED') return `Rescheduled from ${c.oldLabel ?? '—'} to ${c.newLabel ?? '—'}`;
  if (c.action === 'BOOKED') return `Booked new appointment for ${c.newLabel ?? '—'}`;
  if (c.action === 'CANCELLED') return `Cancelled appointment on ${c.oldLabel ?? '—'}`;
  return `${c.action} ${c.oldLabel ?? ''} → ${c.newLabel ?? ''}`.trim();
}

export default function ReceptionApp({ userName, clinicDateLabel }: { userName: string; clinicDateLabel: string }) {
  const [data, setData] = useState<ReceptionData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [doctorFilter, setDoctorFilter] = useState('all');
  const [dateFilter, setDateFilter] = useState('');
  const [resetState, setResetState] = useState<ResetState>('idle');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fetchData = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await fetch('/api/reception', { cache: 'no-store' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error || 'Could not load the reception data.');
      setData({
        appointments: Array.isArray(json.appointments) ? json.appointments : [],
        changes: Array.isArray(json.changes) ? json.changes : [],
        doctors: Array.isArray(json.doctors) ? json.doctors : [],
      });
      setError(null);
      setUpdatedAt(new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Could not load the reception data. Check the connection and try again.');
    } finally {
      if (!silent) setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void fetchData(false);
    const timer = setInterval(() => {
      void fetchData(true);
    }, 8000);
    return () => {
      clearInterval(timer);
      if (resetTimer.current) clearTimeout(resetTimer.current);
    };
  }, [fetchData]);

  async function confirmReset() {
    setResetState('working');
    try {
      const res = await fetch('/api/reception/reset', { method: 'POST' });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json.ok) throw new Error(json.error || 'Reset failed.');
      setDoctorFilter('all');
      setDateFilter('');
      await fetchData(false);
      setResetState('done');
      if (resetTimer.current) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => setResetState('idle'), 2600);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : 'Reset failed. Please try again.');
      setResetState('idle');
    }
  }

  const appointments = data?.appointments ?? [];
  const changes = data?.changes ?? [];
  const doctors = data?.doctors ?? [];

  const filtered = useMemo(
    () =>
      appointments.filter(
        (a) => (doctorFilter === 'all' || String(a.doctorId) === doctorFilter) && (!dateFilter || a.date === dateFilter)
      ),
    [appointments, doctorFilter, dateFilter]
  );

  const bookedCount = appointments.filter((a) => a.status === 'BOOKED').length;
  const cancelledCount = appointments.filter((a) => a.status === 'CANCELLED').length;
  const hasFilters = doctorFilter !== 'all' || dateFilter !== '';

  return (
    <>
      <TopBar userName={userName} roleLabel="Reception" clinicDateLabel={clinicDateLabel} />
      <main className="page">
        <div style={{ marginBottom: 14 }}>
          <h1 className="page-title">
            <Greeting name={userName} />
          </h1>
          <p className="page-sub">Reception dashboard — every appointment in the clinic, the full change history, and a one-click demo reset.</p>
        </div>

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => void fetchData(false)}>
              Try again
            </button>
          </div>
        )}

        <div className="stats-row">
          <div className="stat">
            <div className="stat-num green">{bookedCount}</div>
            <div className="stat-label">Booked appointments</div>
          </div>
          <div className="stat">
            <div className="stat-num muted">{cancelledCount}</div>
            <div className="stat-label">Cancelled</div>
          </div>
          <div className="stat">
            <div className="stat-num">{appointments.length}</div>
            <div className="stat-label">Total appointments</div>
          </div>
          <div className="stat">
            <div className="stat-num">{changes.length}</div>
            <div className="stat-label">Changes recorded</div>
          </div>
        </div>

        <div className="reception-grid">
          <section className="card table-card" aria-label="All appointments">
            <div className="toolbar">
              <div className="filters">
                <label className="filter-field">
                  Doctor
                  <select value={doctorFilter} onChange={(e) => setDoctorFilter(e.target.value)}>
                    <option value="all">All doctors</option>
                    {doctors.map((d) => (
                      <option key={d.id} value={String(d.id)}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="filter-field">
                  Date
                  <input type="date" value={dateFilter} onChange={(e) => setDateFilter(e.target.value)} />
                </label>
                {hasFilters && (
                  <button
                    type="button"
                    className="btn btn-ghost btn-sm"
                    onClick={() => {
                      setDoctorFilter('all');
                      setDateFilter('');
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
              <div className="toolbar-right">
                <span className="updated-at">{updatedAt ? `Updated ${updatedAt} · auto-refreshes` : ''}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => void fetchData(false)} disabled={refreshing}>
                  {refreshing ? 'Refreshing…' : 'Refresh'}
                </button>
                {resetState === 'confirm' && (
                  <div className="reset-confirm" role="alertdialog" aria-label="Confirm demo reset">
                    <span>Delete all appointments, chats and history, and restore the 3 demo appointments?</span>
                    <button type="button" className="btn btn-danger btn-sm" onClick={() => void confirmReset()}>
                      Yes, reset
                    </button>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResetState('idle')}>
                      Cancel
                    </button>
                  </div>
                )}
                {resetState === 'working' && (
                  <button type="button" className="btn btn-danger btn-sm" disabled>
                    Resetting…
                  </button>
                )}
                {resetState === 'done' && <span className="reset-done">Demo data reset ✓</span>}
                {resetState === 'idle' && (
                  <button type="button" className="btn btn-danger btn-sm" onClick={() => setResetState('confirm')}>
                    Reset demo data
                  </button>
                )}
              </div>
            </div>

            {!data && !error && <div className="empty">Loading appointments…</div>}

            {data && (
              <div className="table-wrap">
                <table className="appts">
                  <thead>
                    <tr>
                      <th>Patient</th>
                      <th>Doctor</th>
                      <th>Date</th>
                      <th>Time</th>
                      <th>Status</th>
                      <th>Note</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filtered.map((a) => (
                      <tr key={a.id} className={a.status === 'CANCELLED' ? 'row-cancelled' : undefined}>
                        <td>
                          <div className="cell-main">{a.patientName}</div>
                          <div className="cell-sub">{a.patientEmail}</div>
                        </td>
                        <td>
                          <div className="cell-main">{a.doctorName}</div>
                        </td>
                        <td>
                          <div className="cell-main">{a.shortDate}</div>
                          <div className="cell-sub">{a.weekday}</div>
                        </td>
                        <td>
                          <span className="time-chip">{a.time}</span>
                        </td>
                        <td>
                          <span className={a.status === 'BOOKED' ? 'status-pill booked' : 'status-pill cancelled'}>{a.status}</span>
                        </td>
                        <td>
                          <span className="cell-sub">{a.reason || '—'}</span>
                        </td>
                      </tr>
                    ))}
                    {filtered.length === 0 && (
                      <tr>
                        <td colSpan={6} className="table-empty">
                          {hasFilters ? 'No appointments match these filters.' : 'No appointments yet.'}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="card history-card" aria-label="Change history">
            <div className="panel-head">
              <div>
                <div className="panel-title">Change history</div>
                <div className="page-sub">Newest first — who changed what and when.</div>
              </div>
            </div>
            {!data && !error && <div className="empty">Loading history…</div>}
            {data && changes.length === 0 && (
              <div className="empty">No changes yet. Confirm a booking, reschedule or cancellation and it will appear here.</div>
            )}
            {changes.length > 0 && (
              <div className="history-list">
                {changes.map((c) => (
                  <div key={c.id} className={`history-item action-${c.action}`}>
                    <div className="history-title">
                      <span className="history-tag">{c.action}</span>
                      {changeTitle(c)}
                    </div>
                    <div className="history-sub">
                      {c.byName ?? 'Unknown user'} ({c.byRole ?? 'user'}) · {c.patientName ?? 'Unknown patient'} ·{' '}
                      {c.doctorName ?? 'Unknown doctor'}
                      <br />
                      {c.atLabel}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </main>
    </>
  );
}
