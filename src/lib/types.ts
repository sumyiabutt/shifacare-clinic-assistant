// Shared shapes used by both backend code and client components.

export type ProposalAction = 'book' | 'reschedule' | 'cancel';

export interface ProposalCard {
  proposalId: number;
  action: ProposalAction;
  title: string;
  text: string;
  old: { doctor: string; date: string; time: string } | null;
  next: { doctor: string; date: string; time: string } | null;
  confirmLabel: string;
  cancelLabel: string;
  expiresAt: string;
}
