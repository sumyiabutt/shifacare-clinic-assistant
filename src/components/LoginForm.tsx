'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';

const DEMO_PASSWORD = 'Demo123!';

interface DemoAccount {
  name: string;
  email: string;
  note: string;
  role: 'reception' | 'patient';
  initial: string;
  wide?: boolean;
}

const DEMO_ACCOUNTS: DemoAccount[] = [
  { name: 'Reception', email: 'reception@shifacare.example', note: 'All appointments + change history', role: 'reception', initial: 'R', wide: true },
  { name: 'Bilal Hassan', email: 'bilal@shifacare.example', note: 'Dr. Nadia · Thu 17 Dec, 11:00', role: 'patient', initial: 'B' },
  { name: 'Usama Tariq', email: 'usama@shifacare.example', note: 'Dr. Kashif · Wed 16 Dec, 16:00', role: 'patient', initial: 'U' },
  { name: 'Rabia Anwar', email: 'rabia@shifacare.example', note: 'Dr. Amna (for her child) · Thu 17 Dec', role: 'patient', initial: 'R' },
  { name: 'Hira Siddiqui', email: 'hira@shifacare.example', note: 'No appointments yet', role: 'patient', initial: 'H' },
];

const DOCTORS = [
  { name: 'Dr. Nadia Rehman', email: 'nadia@shifacare.example' },
  { name: 'Dr. Kashif Mir', email: 'kashif@shifacare.example' },
  { name: 'Dr. Amna Farooq', email: 'amna@shifacare.example' },
];

function BrandMark({ big = false }: { big?: boolean }) {
  return (
    <span className={big ? 'brand-mark big' : 'brand-mark'} aria-hidden="true">
      <svg width={big ? 26 : 20} height={big ? 26 : 20} viewBox="0 0 24 24" fill="none">
        <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.3 3 5 6.3 5c2 0 3.6 1.1 4.5 2.7l1.2 2 1.2-2C14.1 6.1 15.7 5 17.7 5 21 5 23.1 8.3 21.6 11.8 19.5 16.4 12 21 12 21z" fill="currentColor" opacity="0.95" />
        <path d="M12 8.6v6.8M8.6 12h6.8" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
      </svg>
    </span>
  );
}

export default function LoginForm({ clinicDateLabel }: { clinicDateLabel: string }) {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function login(loginEmail: string, loginPassword: string, key: string) {
    setBusy(key);
    setError(null);
    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: loginEmail.trim().toLowerCase(), password: loginPassword }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        setError(data.error || 'Login failed. Please try again.');
        setBusy(null);
        return;
      }
      router.push(data.redirect || '/patient');
      router.refresh();
    } catch {
      setError('Could not reach the server. Check your internet connection and try again.');
      setBusy(null);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!email.trim() || !password) {
      setError('Please enter your email and password.');
      return;
    }
    void login(email, password, 'form');
  }

  return (
    <div className="login-wrap">
      <div className="login-card">
        <div className="login-brand">
          <BrandMark big />
          <div>
            <h1>
              ShifaCare <span>Clinic Assistant</span>
            </h1>
            <p className="login-tagline">ShifaCare Family Clinic · Islamabad — book, reschedule or cancel appointments by chat.</p>
          </div>
        </div>
        <div className="login-date">{clinicDateLabel}</div>

        <div className="login-section">
          <div className="section-label">Demo accounts — one click to log in</div>
          <div className="demo-grid">
            {DEMO_ACCOUNTS.map((acc) => (
              <button
                key={acc.email}
                type="button"
                className={acc.wide ? 'demo-btn wide' : 'demo-btn'}
                disabled={busy !== null}
                onClick={() => void login(acc.email, DEMO_PASSWORD, acc.email)}
              >
                <span className={acc.role === 'reception' ? 'demo-avatar reception' : 'demo-avatar'}>{acc.initial}</span>
                <span className="demo-info">
                  <span className="demo-name">{acc.name}</span>
                  <span className="demo-note">
                    {busy === acc.email ? 'Logging in…' : acc.role === 'reception' ? acc.note : `${acc.email.split('@')[0]}@ · ${acc.note}`}
                  </span>
                </span>
                <span className={acc.role === 'reception' ? 'role-badge reception' : 'role-badge'}>
                  {acc.role === 'reception' ? 'Reception' : 'Patient'}
                </span>
              </button>
            ))}
          </div>
          <div className="doctor-row">
            <span>Doctors (read-only view):</span>
            {DOCTORS.map((doc) => (
              <button
                key={doc.email}
                type="button"
                className="mini-account"
                disabled={busy !== null}
                onClick={() => void login(doc.email, DEMO_PASSWORD, doc.email)}
              >
                {doc.name}
              </button>
            ))}
          </div>
        </div>

        <div className="login-divider">or log in with email and password</div>

        <form className="login-form" onSubmit={handleSubmit}>
          <label className="field">
            Email
            <input
              className="input"
              type="email"
              autoComplete="username"
              placeholder="bilal@shifacare.example"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={busy !== null}
            />
          </label>
          <label className="field">
            Password
            <input
              className="input"
              type="password"
              autoComplete="current-password"
              placeholder="••••••••"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={busy !== null}
            />
          </label>
          <button className="btn btn-primary btn-block" type="submit" disabled={busy !== null}>
            {busy === 'form' ? 'Logging in…' : 'Log in'}
          </button>
        </form>

        {error && (
          <div className="form-error" role="alert">
            {error}
          </div>
        )}

        <div className="login-hint">
          Demo password for every account: <code>{DEMO_PASSWORD}</code>
        </div>
      </div>
    </div>
  );
}
