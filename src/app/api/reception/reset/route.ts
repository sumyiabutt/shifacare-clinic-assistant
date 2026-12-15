import { NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/auth';
import { resetDemoData } from '@/lib/seed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Reception only: wipe appointments / change log / chats / proposals and restore the 3 seed appointments. */
export async function POST() {
  const user = await getSessionUser();
  if (!user) return NextResponse.json({ error: 'Not logged in.' }, { status: 401 });
  if (user.role !== 'reception') {
    return NextResponse.json({ error: 'Reception access only.' }, { status: 403 });
  }
  try {
    await resetDemoData();
    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('[reset]', err);
    return NextResponse.json({ error: 'Could not reset the demo data.' }, { status: 500 });
  }
}
