import { readdir, readFile } from 'node:fs/promises';
import pg from 'pg';

pg.types.setTypeParser(20, Number); // bigint: our counters stay far below 2^53

export type Db = pg.Pool;
export type Q = pg.Pool | pg.PoolClient;

export function connect(url: string): Db {
  const db = new pg.Pool({ connectionString: url, max: 10 });
  // Free databases close idle connections. The pool opens new ones, so this must not stop the server.
  db.on('error', (error) => console.warn('Idle database connection closed:', error.message));
  return db;
}

export async function tx<T>(db: Db, work: (q: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function migrate(db: Db) {
  const dir = new URL('../migrations/', import.meta.url);
  await tx(db, async (q) => {
    await q.query('SELECT pg_advisory_xact_lock(7201)');
    await q.query('CREATE TABLE IF NOT EXISTS migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())');
    const done = new Set((await q.query('SELECT name FROM migrations')).rows.map((r) => r.name));
    for (const name of (await readdir(dir)).filter((n) => n.endsWith('.sql')).sort()) {
      if (done.has(name)) continue;
      await q.query(await readFile(new URL(name, dir), 'utf8'));
      await q.query('INSERT INTO migrations (name) VALUES ($1)', [name]);
    }
  });
}
