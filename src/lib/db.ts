// PostgreSQL access (Neon / Supabase) using a small connection pool.

import { Pool, type PoolClient, type QueryResult, type QueryResultRow } from 'pg';
import { SCHEMA_SQL } from './schema';

declare global {
  // Reuse one pool across hot reloads in development.
  var __shifacarePool: Pool | undefined;
}

export function getPool(): Pool {
  if (!global.__shifacarePool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error('DATABASE_URL is not set');
    const isLocal = /localhost|127\.0\.0\.1/.test(connectionString) || /sslmode=disable/.test(connectionString);
    global.__shifacarePool = new Pool({
      connectionString,
      max: 4,
      ssl: isLocal ? undefined : { rejectUnauthorized: false },
    });
  }
  return global.__shifacarePool;
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: unknown[] = []
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params);
}

/** Run a function inside a database transaction (BEGIN / COMMIT / ROLLBACK). */
export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      // ignore rollback failure
    }
    throw err;
  } finally {
    client.release();
  }
}

let schemaReady: Promise<void> | null = null;

/** Create the tables / indexes if they do not exist yet (runs once per server process). */
export function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = query(SCHEMA_SQL)
      .then(() => undefined)
      .catch((err) => {
        schemaReady = null;
        throw err;
      });
  }
  return schemaReady;
}

/** True when an error is a PostgreSQL unique-constraint violation (SQLSTATE 23505). */
export function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}
