'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';

interface TopBarProps {
  userName: string;
  roleLabel: string;
  clinicDateLabel: string;
}

export default function TopBar({ userName, roleLabel, clinicDateLabel }: TopBarProps) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);

  async function logout() {
    setBusy(true);
    try {
      await fetch('/api/logout', { method: 'POST' });
    } catch {
      // even if the request fails, send the user back to the login screen
    }
    router.replace('/login');
    router.refresh();
  }

  return (
    <header className="topbar">
      <div className="topbar-inner">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none">
              <path d="M12 21s-7.5-4.6-9.6-9.2C.9 8.3 3 5 6.3 5c2 0 3.6 1.1 4.5 2.7l1.2 2 1.2-2C14.1 6.1 15.7 5 17.7 5 21 5 23.1 8.3 21.6 11.8 19.5 16.4 12 21 12 21z" fill="currentColor" opacity="0.95" />
              <path d="M12 8.6v6.8M8.6 12h6.8" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" />
            </svg>
          </span>
          <div>
            <div className="brand-name">
              ShifaCare <span>Clinic Assistant</span>
            </div>
            <div className="brand-sub">ShifaCare Family Clinic · Islamabad</div>
          </div>
        </div>

        <div className="topbar-right">
          <span className="date-chip">{clinicDateLabel}</span>
          <span className="user-chip">
            <span className="user-avatar">{userName.trim().charAt(0).toUpperCase() || '?'}</span>
            <span className="user-meta">
              <span className="user-name">{userName}</span>
              <span className="user-role">{roleLabel}</span>
            </span>
          </span>
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => void logout()} disabled={busy}>
            {busy ? 'Logging out…' : 'Log out'}
          </button>
        </div>
      </div>
    </header>
  );
}
