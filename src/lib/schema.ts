// Database schema + fixed demo data (users, doctors, seeded appointments).
// Shared by the seed script, the reset endpoint and the runtime schema check.

export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS doctors (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  speciality TEXT NOT NULL,
  working_days INTEGER[] NOT NULL,   -- JS weekday numbers: 0 = Sunday ... 6 = Saturday
  start_time TEXT NOT NULL,          -- "10:00" (Asia/Karachi)
  end_time TEXT NOT NULL             -- "13:00" (Asia/Karachi)
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('patient', 'reception', 'doctor')),
  doctor_id INTEGER REFERENCES doctors(id)
);

CREATE TABLE IF NOT EXISTS appointments (
  id SERIAL PRIMARY KEY,
  doctor_id INTEGER NOT NULL REFERENCES doctors(id),
  patient_id INTEGER NOT NULL REFERENCES users(id),
  start_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'BOOKED' CHECK (status IN ('BOOKED', 'CANCELLED')),
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The database itself makes double booking impossible: two BOOKED rows can never share
-- the same doctor + start time. Cancelled rows do not block the slot.
CREATE UNIQUE INDEX IF NOT EXISTS appointments_unique_booked_slot
  ON appointments (doctor_id, start_at) WHERE status = 'BOOKED';

CREATE TABLE IF NOT EXISTS change_log (
  id SERIAL PRIMARY KEY,
  appointment_id INTEGER NOT NULL,
  action TEXT NOT NULL,              -- BOOKED | RESCHEDULED | CANCELLED
  old_start TIMESTAMPTZ,
  new_start TIMESTAMPTZ,
  by_user INTEGER REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS pending_proposals (
  id SERIAL PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  action TEXT NOT NULL CHECK (action IN ('book', 'reschedule', 'cancel')),
  appointment_id INTEGER,
  doctor_id INTEGER,
  new_start TIMESTAMPTZ,
  expires_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING', 'CONFIRMED', 'CANCELLED', 'EXPIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
`;

export const DEMO_PASSWORD = 'Demo123!';

export interface DoctorSeed {
  name: string;
  speciality: string;
  working_days: number[];
  start_time: string;
  end_time: string;
}

export const DEMO_DOCTORS: DoctorSeed[] = [
  { name: 'Dr. Nadia Rehman', speciality: 'General Physician', working_days: [1, 2, 3, 4, 5], start_time: '10:00', end_time: '13:00' },
  { name: 'Dr. Kashif Mir', speciality: 'Dentist', working_days: [1, 3, 5], start_time: '15:00', end_time: '18:00' },
  { name: 'Dr. Amna Farooq', speciality: 'Paediatrician (children)', working_days: [2, 4], start_time: '11:00', end_time: '14:00' },
];

export interface UserSeed {
  email: string;
  name: string;
  role: 'patient' | 'reception' | 'doctor';
  doctorName?: string;
}

export const DEMO_USERS: UserSeed[] = [
  { email: 'reception@shifacare.example', name: 'ShifaCare Reception', role: 'reception' },
  { email: 'bilal@shifacare.example', name: 'Bilal Hassan', role: 'patient' },
  { email: 'usama@shifacare.example', name: 'Usama Tariq', role: 'patient' },
  { email: 'rabia@shifacare.example', name: 'Rabia Anwar', role: 'patient' },
  { email: 'hira@shifacare.example', name: 'Hira Siddiqui', role: 'patient' },
  { email: 'nadia@shifacare.example', name: 'Dr. Nadia Rehman', role: 'doctor', doctorName: 'Dr. Nadia Rehman' },
  { email: 'kashif@shifacare.example', name: 'Dr. Kashif Mir', role: 'doctor', doctorName: 'Dr. Kashif Mir' },
  { email: 'amna@shifacare.example', name: 'Dr. Amna Farooq', role: 'doctor', doctorName: 'Dr. Amna Farooq' },
];

export interface AppointmentSeed {
  patientEmail: string;
  doctorName: string;
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:MM Asia/Karachi
  reason: string | null;
}

export const DEMO_APPOINTMENTS: AppointmentSeed[] = [
  { patientEmail: 'bilal@shifacare.example', doctorName: 'Dr. Nadia Rehman', dateStr: '2026-12-17', timeStr: '11:00', reason: null },
  { patientEmail: 'usama@shifacare.example', doctorName: 'Dr. Kashif Mir', dateStr: '2026-12-16', timeStr: '16:00', reason: null },
  { patientEmail: 'rabia@shifacare.example', doctorName: 'Dr. Amna Farooq', dateStr: '2026-12-17', timeStr: '11:00', reason: 'For her child' },
];
