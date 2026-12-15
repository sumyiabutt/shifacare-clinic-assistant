'use client';

import type { ProposalCard } from '@/lib/types';

export type CardState = 'pending' | 'working' | 'confirmed' | 'cancelled' | 'failed';

interface Props {
  card: ProposalCard;
  state: CardState;
  disabled: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}

function tagFor(card: ProposalCard, state: CardState): string {
  if (state === 'pending' || state === 'working' || state === 'failed') return card.title;
  if (state === 'cancelled') return 'Cancelled — no change';
  if (card.action === 'reschedule') return 'Rescheduled';
  if (card.action === 'book') return 'Booked';
  return 'Cancelled';
}

export default function ProposalCardView({ card, state, disabled, onConfirm, onCancel }: Props) {
  const oldLabel = card.action === 'reschedule' ? 'Current appointment' : card.action === 'cancel' ? 'Appointment to cancel' : 'Appointment';
  return (
    <div className={`proposal ${state}`} role="group" aria-label="Confirmation card">
      <div className="proposal-head">
        <span className="proposal-tag">{tagFor(card, state)}</span>
        {state === 'pending' && <span className="proposal-ttl">Nothing changes until you press Confirm</span>}
      </div>

      <div className="proposal-text">{card.text}</div>

      {(card.old || card.next) && (
        <div className="proposal-grid">
          {card.old && (
            <div className="proposal-col">
              <div className="proposal-label">{oldLabel}</div>
              <div className="proposal-when">{card.old.date}</div>
              <div className="proposal-time">{card.old.time}</div>
              <div className="proposal-doc">{card.old.doctor}</div>
            </div>
          )}
          {card.old && card.next && (
            <div className="proposal-arrow" aria-hidden="true">
              →
            </div>
          )}
          {card.next && (
            <div className="proposal-col next">
              <div className="proposal-label">{card.action === 'book' ? 'New appointment' : 'New time'}</div>
              <div className="proposal-when">{card.next.date}</div>
              <div className="proposal-time">{card.next.time}</div>
              <div className="proposal-doc">{card.next.doctor}</div>
            </div>
          )}
        </div>
      )}

      {state === 'pending' && (
        <div className="proposal-actions">
          <button type="button" className="btn btn-primary" onClick={onConfirm} disabled={disabled}>
            {card.confirmLabel || 'Confirm'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={disabled}>
            {card.cancelLabel || 'Cancel'}
          </button>
        </div>
      )}

      {state === 'working' && (
        <div className="proposal-resolved working">
          <span className="spinner" aria-hidden="true" /> Confirming and saving your appointment…
        </div>
      )}
      {state === 'confirmed' && (
        <div className="proposal-resolved confirmed">
          ✓{' '}
          {card.action === 'book'
            ? 'Confirmed — your appointment is booked.'
            : card.action === 'reschedule'
              ? 'Confirmed — your appointment has been moved.'
              : 'Confirmed — your appointment has been cancelled.'}
        </div>
      )}
      {state === 'cancelled' && <div className="proposal-resolved">Cancelled — nothing was changed.</div>}
      {state === 'failed' && (
        <div className="proposal-resolved">Not completed — nothing was changed. See the message above for details.</div>
      )}
    </div>
  );
}
