import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { getLastUserLang, saveChatMessage } from '@/lib/chat';
import { confirmProposal } from '@/lib/proposals';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Called directly by the Confirm button (never via the AI). Body: { proposalId }. */
export async function POST(req: Request) {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ ok: false, code: 'UNAUTHENTICATED', reply: 'Please log in again.' }, { status: 401 });
  if (user.role !== 'patient') {
    return NextResponse.json({ ok: false, code: 'FORBIDDEN', reply: 'Only patients can confirm their own appointments.' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({}));
  const proposalId = Number(body.proposalId);
  if (!Number.isInteger(proposalId) || proposalId <= 0) {
    return NextResponse.json({ ok: false, code: 'BAD_REQUEST', reply: 'proposalId is required.' }, { status: 400 });
  }

  try {
    const lang = await getLastUserLang(user.id);
    const result = await confirmProposal(user, proposalId, lang);
    await saveChatMessage(user.id, 'assistant', result.reply);
    return NextResponse.json(result);
  } catch (err) {
    console.error('[confirm]', err);
    return NextResponse.json(
      { ok: false, code: 'ERROR', reply: 'Something went wrong while confirming. Nothing was changed — please try again.' },
      { status: 500 }
    );
  }
}
