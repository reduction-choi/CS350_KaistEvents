import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { DATABASE_URL } from '../config.js';

// COUNT(*) and BIGINT come back as strings by default; they are always small here.
pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));

let pool = null;

/** Local servers do not use TLS; hosted ones (e.g. Supabase) require it. */
function connectionOptions() {
  const host = (() => {
    try { return new URL(DATABASE_URL).hostname; } catch { return ''; }
  })();
  const local = ['localhost', '127.0.0.1', '::1', ''].includes(host);
  return {
    connectionString: DATABASE_URL,
    ssl: local ? false : { rejectUnauthorized: false },
    max: 10,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
  };
}

/** Returns the shared pool (created lazily from DATABASE_URL). */
export function getPool() {
  if (!pool) {
    pool = new pg.Pool(connectionOptions());
    pool.on('error', () => { /* idle client errors are reported on next use */ });
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    const current = pool;
    pool = null;
    await current.end();
  }
}

/**
 * Converts `?` placeholders to `$1, $2…` (outside string literals). An array parameter
 * expands to a list, so `IN (?)` works with arrays (callers never pass empty arrays).
 */
export function toPg(sql, params = []) {
  const values = [];
  let text = '';
  let index = 0;
  let inString = false;
  for (const ch of sql) {
    if (ch === "'") inString = !inString;
    if (ch !== '?' || inString) { text += ch; continue; }
    const value = params[index];
    index += 1;
    if (Array.isArray(value)) {
      text += value.map((item) => { values.push(item); return `$${values.length}`; }).join(', ');
    } else {
      values.push(value === undefined ? null : value);
      text += `$${values.length}`;
    }
  }
  return { text, values };
}

/** Small helper API: `q` returns rows (with `affectedRows`), `one` returns the first row or null. */
function wrap(executor) {
  const run = async (sql, params) => {
    const { text, values } = toPg(sql, params);
    const result = await executor.query(text, values);
    const rows = result.rows ?? [];
    rows.affectedRows = result.rowCount ?? 0;
    return rows;
  };
  return {
    q: run,
    async one(sql, params) {
      const rows = await run(sql, params);
      return rows[0] ?? null;
    },
  };
}

export const db = {
  q: (sql, params) => wrap(getPool()).q(sql, params),
  one: (sql, params) => wrap(getPool()).one(sql, params),
};

// deadlock_detected, serialization_failure, lock_not_available
const RETRYABLE = new Set(['40P01', '40001', '55P03']);

/**
 * Runs `fn(tx)` inside a READ COMMITTED transaction (REQ-DATA-02): reads after a row lock
 * (e.g. the event row) see the latest committed seats. Deadlocks are retried a few times.
 */
export async function transaction(fn) {
  for (let attempt = 1; ; attempt += 1) {
    const client = await getPool().connect();
    try {
      await client.query('BEGIN ISOLATION LEVEL READ COMMITTED');
      const result = await fn(wrap(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      if (!(RETRYABLE.has(error.code) && attempt < 4)) throw error;
    } finally {
      client.release();
    }
  }
}

/** Creates tables and indexes if they do not exist (idempotent). */
export async function migrate() {
  const dir = path.dirname(fileURLToPath(import.meta.url));
  const sql = await readFile(path.join(dir, 'schema.sql'), 'utf8');
  const client = new pg.Client(connectionOptions());
  await client.connect();
  try {
    await client.query(sql);
  } finally {
    await client.end();
  }
}

export const isDuplicate = (error) => error?.code === '23505'; // unique_violation
