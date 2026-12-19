import pg from 'pg';
import type { DbConfig } from './config.js';

const { Pool, types } = pg;

// Return PostgreSQL DATE (OID 1082) as raw 'YYYY-MM-DD' string to prevent timezone drift.
types.setTypeParser(1082, (value: string) => value);

export type DbPool = pg.Pool;
export type DbClient = pg.PoolClient;

export function createPool(dbConfig: DbConfig): DbPool {
  return new Pool({
    ...dbConfig,
    max: 5,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
  });
}

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
