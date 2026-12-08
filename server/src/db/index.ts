import fs from 'node:fs';
import path from 'node:path';
import BetterSqlite3 from 'better-sqlite3';
import { Kysely, PostgresDialect, SqliteDialect, sql } from 'kysely';
import pg from 'pg';
import type { MonitorEnv } from '../config/env.js';
import type { Database } from './schema.js';

export type Db = Kysely<Database>;
export type Dialect = 'sqlite' | 'postgres';

export interface DbHandle {
    db: Db;
    dialect: Dialect;
    close: () => Promise<void>;
}

export function openDatabase(env: Pick<MonitorEnv, 'DATABASE_URL' | 'SQLITE_PATH'>): DbHandle {
    if (env.DATABASE_URL) {
        pg.types.setTypeParser(20, (value) => Number.parseInt(value, 10));
        pg.types.setTypeParser(1700, (value) => Number.parseFloat(value));
        const ssl = /sslmode=disable/.test(env.DATABASE_URL) || /@(localhost|127\.0\.0\.1)/.test(env.DATABASE_URL) ? undefined : { rejectUnauthorized: false };
        const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10, ssl });
        const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) });
        return { db, dialect: 'postgres', close: () => db.destroy() };
    }
    const file = env.SQLITE_PATH === ':memory:' ? ':memory:' : path.resolve(env.SQLITE_PATH);
    if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
    const sqlite = new BetterSqlite3(file);
    sqlite.pragma('journal_mode = WAL');
    sqlite.pragma('busy_timeout = 5000');
    sqlite.pragma('synchronous = NORMAL');
    const db = new Kysely<Database>({ dialect: new SqliteDialect({ database: sqlite }) });
    return { db, dialect: 'sqlite', close: () => db.destroy() };
}

export async function ping(db: Db) {
    await sql`select 1`.execute(db);
}
