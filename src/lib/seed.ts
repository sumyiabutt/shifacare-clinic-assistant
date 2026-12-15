// Seeding and resetting the demo data.

import bcrypt from 'bcryptjs';
import type { PoolClient } from 'pg';
import { ensureSchema, getPool, isUniqueViolation } from './db';
import { DEMO_APPOINTMENTS, DEMO_DOCTORS, DEMO_PASSWORD, DEMO_USERS } from './schema';
import { karachiToUtcDate } from './time';

async function upsertDoctorsAndUsers(client: PoolClient): Promise<void> {
  for (const d of DEMO_DOCTORS) {
    await client.query(
      `INSERT INTO doctors (name, speciality, working_days, start_time, end_time)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (name) DO UPDATE
         SET speciality = EXCLUDED.speciality,
             working_days = EXCLUDED.working_days,
             start_time = EXCLUDED.start_time,
             end_time = EXCLUDED.end_time`,
      [d.name, d.speciality, d.working_days, d.start_time, d.end_time]
    );
  }

  const passwordHash = await bcrypt.hash(DEMO_PASSWORD, 10);
  for (const u of DEMO_USERS) {
    let doctorId: number | null = null;
    if (u.doctorName) {
      const doc = await client.query<{ id: number }>('SELECT id FROM doctors WHERE name = $1', [u.doctorName]);
      doctorId = doc.rows[0]?.id ?? null;
    }
    await client.query(
      `INSERT INTO users (email, password_hash, name, role, doctor_id)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (email) DO UPDATE
         SET password_hash = EXCLUDED.password_hash,
             name = EXCLUDED.name,
             role = EXCLUDED.role,
             doctor_id = EXCLUDED.doctor_id`,
      [u.email, passwordHash, u.name, u.role, doctorId]
    );
  }
}

async function insertSeedAppointments(client: PoolClient): Promise<void> {
  for (const a of DEMO_APPOINTMENTS) {
    const doc = await client.query<{ id: number }>('SELECT id FROM doctors WHERE name = $1', [a.doctorName]);
    const pat = await client.query<{ id: number }>('SELECT id FROM users WHERE email = $1', [a.patientEmail]);
    if (!doc.rows[0] || !pat.rows[0]) throw new Error(`Seed data missing doctor/patient for ${a.doctorName} / ${a.patientEmail}`);
    await client.query(
      `INSERT INTO appointments (doctor_id, patient_id, start_at, status, reason)
       VALUES ($1, $2, $3, 'BOOKED', $4)`,
      [doc.rows[0].id, pat.rows[0].id, karachiToUtcDate(a.dateStr, a.timeStr), a.reason]
    );
  }
}

/** First-run seed: create tables, demo users/doctors, and the 3 seed appointments if there are none. */
export async function seedIfEmpty(): Promise<'seeded' | 'already-seeded'> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await upsertDoctorsAndUsers(client);
    const count = await client.query<{ n: number }>('SELECT COUNT(*)::int AS n FROM appointments');
    if (count.rows[0].n > 0) {
      await client.query('COMMIT');
      return 'already-seeded';
    }
    try {
      await insertSeedAppointments(client);
    } catch (err) {
      // Two first-run requests at the same moment: the other one already inserted the seeds.
      if (isUniqueViolation(err)) {
        await client.query('ROLLBACK');
        return 'already-seeded';
      }
      throw err;
    }
    await client.query('COMMIT');
    return 'seeded';
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Delete ALL appointments, change logs, chats and pending proposals, then restore the 3 seed appointments. */
export async function resetDemoData(): Promise<void> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    await client.query('TRUNCATE appointments, change_log, chat_messages, pending_proposals RESTART IDENTITY');
    await upsertDoctorsAndUsers(client);
    await insertSeedAppointments(client);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
