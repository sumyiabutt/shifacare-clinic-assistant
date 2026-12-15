// Seed script:
//   npm run seed        -> create tables + demo users/doctors, and insert the 3 demo appointments if the table is empty
//   npm run seed:reset  -> delete everything and restore exactly the 3 demo appointments

import 'dotenv/config';
import { resetDemoData, seedIfEmpty } from '../src/lib/seed';
import { getPool } from '../src/lib/db';

async function main() {
  const reset = process.argv.includes('--reset');
  if (!process.env.DATABASE_URL) {
    console.error('DATABASE_URL is not set. Copy .env.example to .env and fill it in first.');
    process.exit(1);
  }
  if (reset) {
    await resetDemoData();
    console.log('Demo data reset: all appointments, chats, proposals and change logs deleted. 3 demo appointments restored.');
  } else {
    const result = await seedIfEmpty();
    console.log(
      result === 'seeded'
        ? 'Database ready: tables created, demo users/doctors added, 3 demo appointments inserted.'
        : 'Database already has appointments — demo users/doctors refreshed, appointments left unchanged.'
    );
  }
  console.log('Demo logins (password for all: Demo123!):');
  console.log('  reception@shifacare.example  (reception)');
  console.log('  bilal@shifacare.example      (patient)');
  console.log('  usama@shifacare.example      (patient)');
  console.log('  rabia@shifacare.example      (patient)');
  console.log('  hira@shifacare.example       (patient)');
  console.log('  nadia@ / kashif@ / amna@shifacare.example  (doctors, read-only)');
}

main()
  .then(async () => {
    await getPool().end().catch(() => undefined);
    process.exit(0);
  })
  .catch(async (err) => {
    console.error('Seed failed:', err instanceof Error ? err.message : err);
    await getPool().end().catch(() => undefined);
    process.exit(1);
  });
