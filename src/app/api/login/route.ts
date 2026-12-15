import { NextResponse } from 'next/server';
import { redirectPathForRole, setSessionCookie, verifyPassword, type SessionUser } from '@/lib/auth';
import { ensureSchema, query } from '@/lib/db';
import { seedIfEmpty } from '@/lib/seed';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const password = typeof body.password === 'string' ? body.password : '';
    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required.' }, { status: 400 });
    }

    await ensureSchema();
    // First run against an empty database: create the demo users/doctors/appointments automatically.
    const count = await query<{ n: number }>('SELECT COUNT(*)::int AS n FROM users');
    if (count.rows[0].n === 0) await seedIfEmpty();

    const res = await query<{ id: number; email: string; name: string; role: SessionUser['role']; password_hash: string }>(
      'SELECT id, email, name, role, password_hash FROM users WHERE email = $1',
      [email]
    );
    const row = res.rows[0];
    if (!row || !(await verifyPassword(password, row.password_hash))) {
      return NextResponse.json({ error: 'Invalid email or password.' }, { status: 401 });
    }

    await setSessionCookie({ id: row.id, role: row.role });
    return NextResponse.json({
      ok: true,
      user: { id: row.id, email: row.email, name: row.name, role: row.role },
      redirect: redirectPathForRole(row.role),
    });
  } catch (err) {
    console.error('[login]', err);
    return NextResponse.json(
      { error: 'Login failed. Please check the database connection (DATABASE_URL) and try again.' },
      { status: 500 }
    );
  }
}
