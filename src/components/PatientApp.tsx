'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import TopBar from '@/components/TopBar';
import Greeting from '@/components/Greeting';
import ProposalCardView, { type CardState } from '@/components/ProposalCardView';
import type { ProposalCard } from '@/lib/types';

interface Appt {
  id: number;
  doctor: string;
  speciality: string;
  date: string;
  dateLabel: string;
  shortDate: string;
  weekday: string;
  time: string;
  status: 'BOOKED' | 'CANCELLED';
  reason: string | null;
}

interface UiMessage {
  id: string;
  role: 'user' | 'assistant' | 'error';
  content: string;
}

interface CardView {
  card: ProposalCard;
  state: CardState;
}

const EXAMPLE_PROMPTS = [
  'Move my appointment to Friday, same time',
  'Book me with the dentist on Wednesday at 4 PM',
  'What appointments do I have?',
  'Parson busy hoon, Friday kar do',
  'Book Dr. Nadia on Saturday at 11',
];

let localCounter = 0;
function localId(): string {
  localCounter += 1;
  return `local-${localCounter}`;
}

const GENERIC_ERROR = 'Sorry, something went wrong while sending your message. Please check your connection and try again.';

export default function PatientApp({ userName, clinicDateLabel }: { userName: string; clinicDateLabel: string }) {
  const [messages, setMessages] = useState<UiMessage[]>([]);
  const [card, setCard] = useState<CardView | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState('');
  const [appts, setAppts] = useState<Appt[] | null>(null);
  const [apptsError, setApptsError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const loadAppointments = useCallback(async () => {
    try {
      const res = await fetch('/api/my-appointments', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load appointments');
      setAppts(Array.isArray(data.appointments) ? data.appointments : []);
      setApptsError(null);
    } catch {
      setApptsError('Could not load your appointments. Please refresh the page.');
    }
  }, []);

  /** Reloads chat history and the active confirmation card from the database. */
  const syncChat = useCallback(async () => {
    try {
      const res = await fetch('/api/chat', { cache: 'no-store' });
      if (!res.ok) return;
      const data = await res.json();
      const dbMessages: UiMessage[] = (Array.isArray(data.messages) ? data.messages : []).map(
        (m: { id: number; role: 'user' | 'assistant'; content: string }) => ({
          id: `db-${m.id}`,
          role: m.role,
          content: m.content,
        })
      );
      setMessages((prev) => [...dbMessages, ...prev.filter((m) => m.role === 'error')]);
      if (data.pendingProposal) {
        setCard({ card: data.pendingProposal as ProposalCard, state: 'pending' });
      } else {
        setCard((prev) => (prev && prev.state === 'pending' ? null : prev));
      }
    } catch {
      // keep whatever is on screen
    }
  }, []);

  useEffect(() => {
    void syncChat();
    void loadAppointments();
  }, [syncChat, loadAppointments]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [messages, card, status]);

  async function sendMessage(raw: string) {
    const text = raw.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setStatus('Understanding your request...');
    setMessages((prev) => [...prev, { id: localId(), role: 'user', content: text }]);

    try {
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text }),
      });
      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('ndjson') || !res.body) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Request failed');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let finalEvent: { reply?: string; error?: boolean; changed?: boolean } | null = null;

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const ev = JSON.parse(trimmed);
          if (ev.type === 'status' && typeof ev.text === 'string') setStatus(ev.text);
          else if (ev.type === 'final') finalEvent = ev;
        } catch {
          // ignore malformed line
        }
      };

      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nl = buffer.indexOf('\n');
        while (nl >= 0) {
          handleLine(buffer.slice(0, nl));
          buffer = buffer.slice(nl + 1);
          nl = buffer.indexOf('\n');
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) handleLine(buffer);

      if (!finalEvent) throw new Error('no-reply');
      const final = finalEvent as { reply?: string; error?: boolean };
      if (final.error) {
        // The message was saved, but no assistant reply was stored — show the error bubble locally.
        setMessages((prev) => [...prev, { id: localId(), role: 'error', content: final.reply || GENERIC_ERROR }]);
      } else {
        await syncChat();
      }
      await loadAppointments();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const detail = msg && msg !== 'Request failed' && msg !== 'no-reply' && msg !== 'Failed to fetch' ? ` (${msg})` : '';
      setMessages((prev) => [...prev, { id: localId(), role: 'error', content: `${GENERIC_ERROR}${detail}` }]);
    } finally {
      setStatus(null);
      setBusy(false);
    }
  }

  async function handleConfirm() {
    if (!card || card.state !== 'pending' || busy) return;
    const proposalId = card.card.proposalId;
    setCard({ ...card, state: 'working' });
    setBusy(true);
    try {
      const res = await fetch('/api/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId }),
      });
      const data = await res.json().catch(() => ({}));
      const dropCard = ['NOT_FOUND', 'ALREADY_HANDLED', 'EXPIRED', 'UNAUTHENTICATED', 'BAD_REQUEST', 'FORBIDDEN'].includes(data.code);
      await Promise.all([syncChat(), loadAppointments()]);
      setCard((prev) => {
        if (dropCard) return null;
        if (!prev || prev.card.proposalId !== proposalId) return prev;
        return { ...prev, state: data.ok ? 'confirmed' : 'failed' };
      });
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: localId(), role: 'error', content: 'Could not reach the server. Nothing was changed — please try again.' },
      ]);
      setCard((prev) => (prev && prev.card.proposalId === proposalId ? { ...prev, state: 'failed' } : prev));
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!card || card.state !== 'pending' || busy) return;
    const proposalId = card.card.proposalId;
    setCard({ ...card, state: 'working' });
    setBusy(true);
    try {
      const res = await fetch('/api/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ proposalId }),
      });
      const data = await res.json().catch(() => ({}));
      const dropCard = ['NOT_FOUND', 'ALREADY_HANDLED', 'UNAUTHENTICATED', 'BAD_REQUEST', 'FORBIDDEN'].includes(data.code);
      await syncChat();
      setCard((prev) => {
        if (dropCard) return null;
        if (!prev || prev.card.proposalId !== proposalId) return prev;
        return { ...prev, state: 'cancelled' };
      });
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: localId(), role: 'error', content: 'Could not reach the server. Nothing was changed — please try again.' },
      ]);
      setCard((prev) => (prev && prev.card.proposalId === proposalId ? { ...prev, state: 'cancelled' } : prev));
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    void sendMessage(input);
  }

  const firstName = userName.split(' ')[0] || userName;
  const activeAppts = appts ? appts.filter((a) => a.status === 'BOOKED') : [];
  const showEmpty = messages.length === 0 && !card && !status;

  return (
    <>
      <TopBar userName={userName} roleLabel="Patient" clinicDateLabel={clinicDateLabel} />
      <main className="page">
        <div style={{ marginBottom: 14 }}>
          <h1 className="page-title">
            <Greeting name={firstName} />
          </h1>
          <p className="page-sub">Patient dashboard — ask the clinic assistant to book, reschedule or cancel an appointment.</p>
        </div>
        <div className="patient-grid">
          <section className="card chat-card" aria-label="Clinic assistant chat">
            <div className="chat-head">
              <div>
                <h2 className="panel-title">Clinic Assistant</h2>
                <p className="page-sub">Ask in English or Roman Urdu — you always confirm before anything changes.</p>
              </div>
            </div>

            <div className="chat-body" aria-live="polite">
              {showEmpty && (
                <div className="chat-empty">
                  <div className="chat-empty-icon" aria-hidden="true">
                    <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                      <path
                        d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H10l-4.2 3.4c-.6.5-1.3 0-1.3-.7V16.4A2.5 2.5 0 0 1 4 14.2V6.5Z"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinejoin="round"
                      />
                      <path d="M8 9h8M8 12h5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
                    </svg>
                  </div>
                  <h3>Assalam-o-Alaikum, {firstName}!</h3>
                  <p>
                    Ask me to book, reschedule or cancel an appointment. I will show a confirmation card and nothing is saved until you press
                    Confirm.
                  </p>
                </div>
              )}

              {messages.map((m) => (
                <div key={m.id} className={`msg ${m.role}`}>
                  {m.content}
                </div>
              ))}

              {card && (
                <ProposalCardView card={card.card} state={card.state} disabled={busy} onConfirm={() => void handleConfirm()} onCancel={() => void handleCancel()} />
              )}

              {status && (
                <div className="msg assistant msg-status" role="status">
                  <span className="spinner" aria-hidden="true" />
                  {status}
                </div>
              )}
              <div ref={endRef} />
            </div>

            <div className="prompt-chips" aria-label="Example prompts">
              {EXAMPLE_PROMPTS.map((p) => (
                <button key={p} type="button" className="chip" disabled={busy} onClick={() => void sendMessage(p)}>
                  {p}
                </button>
              ))}
            </div>

            <form className="composer" onSubmit={handleSubmit}>
              <input
                className="composer-input"
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Type your message… e.g. Book me with Dr. Nadia on Friday at 11"
                aria-label="Message"
                maxLength={1000}
                disabled={busy}
                autoComplete="off"
              />
              <button className="btn btn-primary send-btn" type="submit" disabled={busy || !input.trim()}>
                {busy ? 'Working…' : 'Send'}
              </button>
            </form>
          </section>

          <aside className="card appt-panel" aria-label="My appointments">
            <div className="panel-head">
              <div>
                <div className="panel-title">My appointments</div>
                <div className="page-sub">Updates right after every change.</div>
              </div>
              <span className="count-badge" title="Booked appointments">
                {appts ? activeAppts.length : '–'}
              </span>
            </div>

            {apptsError && <div className="form-error">{apptsError}</div>}

            {!appts && !apptsError && <div className="empty">Loading your appointments…</div>}

            {appts && appts.length === 0 && (
              <div className="empty">No appointments yet. Ask the assistant to book one for you.</div>
            )}

            {appts && appts.length > 0 && (
              <div className="appt-list">
                {appts.map((a) => (
                  <div key={a.id} className={a.status === 'CANCELLED' ? 'appt-item is-cancelled' : 'appt-item'}>
                    <div className="appt-top">
                      <div>
                        <div className="appt-doctor">{a.doctor}</div>
                        <div className="appt-speciality">{a.speciality}</div>
                      </div>
                      <span className={a.status === 'BOOKED' ? 'badge badge-booked' : 'badge badge-cancelled'}>
                        {a.status === 'BOOKED' ? 'Booked' : 'Cancelled'}
                      </span>
                    </div>
                    <div className="appt-when">
                      <span className="appt-date">{a.shortDate}</span>
                      <span className="appt-time">{a.time}</span>
                    </div>
                    {a.reason && <div className="appt-note">{a.reason}</div>}
                  </div>
                ))}
              </div>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}
