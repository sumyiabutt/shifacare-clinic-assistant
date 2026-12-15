// Authentication: hashed passwords (bcrypt) + a signed, httpOnly session cookie (HMAC-SHA256).

import { createHmac, timingSafeEqual } from 'node:crypto';
import { cookies } from 'next/headers';
import bcrypt from 'bcryptjs';
import { ensureSchema, query } from './db';

export const SESSION_COOKIE = 'shifacare_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 days

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  role: 'patient' | 'reception' | 'doctor';
  doctor_id: number | null;
}

function sessionSecret(): string {
  const secret = process.env.SESSION_SECRET;
  if (!secret || secret.length < 8) throw new Error('SESSION_SECRET is missing or too short');
  return secret;
}

function sign(payload: string): string {
  return createHmac('sha256', sessionSecret()).update(payload).digest('base64url');
}

export function createSessionToken(user: Pick<SessionUser, 'id' | 'role'>): string {
  const payload = Buffer.from(
    JSON.stringify({ uid: user.id, role: user.role, exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS })
  ).toString('base64url');
  return `${payload}.${sign(payload)}`;
}

export function verifySessionToken(token: string): { uid: number } | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, signature] = parts;
  const expected = sign(payload);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid?: unknown; exp?: unknown };
    if (typeof data.uid !== 'number' || typeof data.exp !== 'number') return null;
    if (data.exp < Math.floor(Date.now() / 1000)) return null;
    return { uid: data.uid };
  } catch {
    return null;
  }
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.NODE_ENV === 'production',
  path: '/',
};

export async function setSessionCookie(user: Pick<SessionUser, 'id' | 'role'>): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, createSessionToken(user), { ...cookieOptions, maxAge: SESSION_TTL_SECONDS });
}

export async function clearSessionCookie(): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, '', { ...cookieOptions, maxAge: 0 });
}

/** Reads the signed cookie, checks it, and loads the fresh user row from the database. */
export async function getSessionUser(): Promise<SessionUser | null> {
  try {
    const store = await cookies();
    const token = store.get(SESSION_COOKIE)?.value;
    if (!token) return null;
    const verified = verifySessionToken(token);
    if (!verified) return null;
    await ensureSchema();
    const res = await query<SessionUser>('SELECT id, email, name, role, doctor_id FROM users WHERE id = $1', [verified.uid]);
    return res.rows[0] ?? null;
  } catch {
    return null;
  }
}

export function redirectPathForRole(role: string): string {
  if (role === 'reception') return '/reception';
  if (role === 'doctor') return '/doctor';
  return '/patient';
}
