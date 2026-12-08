import { sql } from 'kysely';
import type { Db, Dialect } from './index.js';

type Migration = { version: number; name: string; up: (db: Db, dialect: Dialect) => Promise<void> };

const MIGRATIONS: Migration[] = [
    {
        version: 1,
        name: 'initial',
        async up(db, dialect) {
            const serial = (table: string) =>
                dialect === 'postgres'
                    ? db.schema.createTable(table).ifNotExists().addColumn('id', 'serial', (c) => c.primaryKey())
                    : db.schema.createTable(table).ifNotExists().addColumn('id', 'integer', (c) => c.primaryKey().autoIncrement());

            await db.schema
                .createTable('services')
                .ifNotExists()
                .addColumn('id', 'text', (c) => c.primaryKey())
                .addColumn('name', 'text', (c) => c.notNull())
                .addColumn('provider', 'text', (c) => c.notNull())
                .addColumn('category', 'text', (c) => c.notNull())
                .addColumn('group_name', 'text', (c) => c.notNull())
                .addColumn('criticality', 'text', (c) => c.notNull())
                .addColumn('description', 'text', (c) => c.notNull())
                .addColumn('impact', 'text', (c) => c.notNull())
                .addColumn('sources_json', 'text', (c) => c.notNull())
                .addColumn('updated_at', 'bigint', (c) => c.notNull())
                .execute();

            await db.schema
                .createTable('checks')
                .ifNotExists()
                .addColumn('id', 'text', (c) => c.primaryKey())
                .addColumn('service_id', 'text', (c) => c.notNull())
                .addColumn('name', 'text', (c) => c.notNull())
                .addColumn('description', 'text', (c) => c.notNull())
                .addColumn('kind', 'text', (c) => c.notNull())
                .addColumn('strategy', 'text', (c) => c.notNull())
                .addColumn('method', 'text', (c) => c.notNull())
                .addColumn('endpoint', 'text', (c) => c.notNull())
                .addColumn('auth', 'text', (c) => c.notNull())
                .addColumn('expected', 'text', (c) => c.notNull())
                .addColumn('coverage_json', 'text', (c) => c.notNull())
                .addColumn('limitations_json', 'text', (c) => c.notNull())
                .addColumn('default_interval_sec', 'integer', (c) => c.notNull())
                .addColumn('min_interval_sec', 'integer', (c) => c.notNull())
                .addColumn('default_timeout_ms', 'integer', (c) => c.notNull())
                .addColumn('latency_threshold_ms', 'integer', (c) => c.notNull())
                .addColumn('cost', 'text', (c) => c.notNull())
                .addColumn('cost_note', 'text')
                .addColumn('side_effects', 'text', (c) => c.notNull())
                .addColumn('side_effect_note', 'text')
                .addColumn('requests_per_run', 'integer', (c) => c.notNull())
                .addColumn('provider', 'text', (c) => c.notNull())
                .addColumn('default_enabled', 'integer', (c) => c.notNull())
                .addColumn('updated_at', 'bigint', (c) => c.notNull())
                .execute();

            await db.schema
                .createTable('check_overrides')
                .ifNotExists()
                .addColumn('check_id', 'text', (c) => c.primaryKey())
                .addColumn('enabled', 'integer')
                .addColumn('interval_sec', 'integer')
                .addColumn('timeout_ms', 'integer')
                .addColumn('latency_threshold_ms', 'integer')
                .addColumn('updated_at', 'bigint', (c) => c.notNull())
                .addColumn('updated_by', 'text')
                .execute();

            await db.schema
                .createTable('check_state')
                .ifNotExists()
                .addColumn('check_id', 'text', (c) => c.primaryKey())
                .addColumn('status', 'text', (c) => c.notNull())
                .addColumn('message', 'text')
                .addColumn('config_status', 'text', (c) => c.notNull())
                .addColumn('config_detail', 'text')
                .addColumn('last_result_id', 'bigint')
                .addColumn('last_started_at', 'bigint')
                .addColumn('last_finished_at', 'bigint')
                .addColumn('last_success_at', 'bigint')
                .addColumn('last_failure_at', 'bigint')
                .addColumn('consecutive_failures', 'integer', (c) => c.notNull().defaultTo(0))
                .addColumn('consecutive_successes', 'integer', (c) => c.notNull().defaultTo(0))
                .addColumn('next_run_at', 'bigint')
                .addColumn('backoff_until', 'bigint')
                .addColumn('latency_ms', 'integer')
                .addColumn('http_status', 'integer')
                .addColumn('error_category', 'text')
                .addColumn('updated_at', 'bigint', (c) => c.notNull())
                .execute();

            await serial('check_results')
                .addColumn('check_id', 'text', (c) => c.notNull())
                .addColumn('service_id', 'text', (c) => c.notNull())
                .addColumn('started_at', 'bigint', (c) => c.notNull())
                .addColumn('finished_at', 'bigint', (c) => c.notNull())
                .addColumn('latency_ms', 'integer', (c) => c.notNull())
                .addColumn('status', 'text', (c) => c.notNull())
                .addColumn('http_status', 'integer')
                .addColumn('error_category', 'text')
                .addColumn('message', 'text', (c) => c.notNull())
                .addColumn('validations_json', 'text')
                .addColumn('metrics_json', 'text')
                .addColumn('attempts', 'integer', (c) => c.notNull())
                .addColumn('trigger', 'text', (c) => c.notNull())
                .addColumn('instance_id', 'text', (c) => c.notNull())
                .execute();
            await db.schema.createIndex('idx_results_check_time').ifNotExists().on('check_results').columns(['check_id', 'started_at']).execute();
            await db.schema.createIndex('idx_results_time').ifNotExists().on('check_results').column('started_at').execute();
            await db.schema.createIndex('idx_results_service_time').ifNotExists().on('check_results').columns(['service_id', 'started_at']).execute();

            await db.schema
                .createTable('check_rollups')
                .ifNotExists()
                .addColumn('check_id', 'text', (c) => c.notNull())
                .addColumn('hour_start', 'bigint', (c) => c.notNull())
                .addColumn('total', 'integer', (c) => c.notNull())
                .addColumn('up_count', 'integer', (c) => c.notNull())
                .addColumn('degraded_count', 'integer', (c) => c.notNull())
                .addColumn('down_count', 'integer', (c) => c.notNull())
                .addColumn('latency_sum', 'bigint', (c) => c.notNull())
                .addColumn('latency_max', 'integer', (c) => c.notNull())
                .addPrimaryKeyConstraint('pk_rollups', ['check_id', 'hour_start'])
                .execute();
            await db.schema.createIndex('idx_rollups_time').ifNotExists().on('check_rollups').column('hour_start').execute();

            await serial('incidents')
                .addColumn('check_id', 'text', (c) => c.notNull())
                .addColumn('service_id', 'text', (c) => c.notNull())
                .addColumn('status', 'text', (c) => c.notNull())
                .addColumn('severity', 'text', (c) => c.notNull())
                .addColumn('title', 'text', (c) => c.notNull())
                .addColumn('opened_at', 'bigint', (c) => c.notNull())
                .addColumn('resolved_at', 'bigint')
                .addColumn('last_failure_at', 'bigint', (c) => c.notNull())
                .addColumn('failure_count', 'integer', (c) => c.notNull())
                .addColumn('last_status', 'text', (c) => c.notNull())
                .addColumn('last_message', 'text', (c) => c.notNull())
                .addColumn('escalated_at', 'bigint')
                .addColumn('acknowledged_at', 'bigint')
                .addColumn('acknowledged_by', 'text')
                .addColumn('opened_alert_suppressed', 'integer', (c) => c.notNull().defaultTo(0))
                .execute();
            await db.schema.createIndex('idx_incidents_check_status').ifNotExists().on('incidents').columns(['check_id', 'status']).execute();
            await db.schema.createIndex('idx_incidents_opened').ifNotExists().on('incidents').column('opened_at').execute();

            await serial('alerts')
                .addColumn('incident_id', 'integer')
                .addColumn('channel', 'text', (c) => c.notNull())
                .addColumn('kind', 'text', (c) => c.notNull())
                .addColumn('status', 'text', (c) => c.notNull())
                .addColumn('detail', 'text')
                .addColumn('created_at', 'bigint', (c) => c.notNull())
                .execute();
            await db.schema.createIndex('idx_alerts_time').ifNotExists().on('alerts').column('created_at').execute();

            await db.schema
                .createTable('settings')
                .ifNotExists()
                .addColumn('key', 'text', (c) => c.primaryKey())
                .addColumn('value_json', 'text', (c) => c.notNull())
                .addColumn('updated_at', 'bigint', (c) => c.notNull())
                .execute();

            await serial('run_requests')
                .addColumn('check_id', 'text', (c) => c.notNull())
                .addColumn('requested_at', 'bigint', (c) => c.notNull())
                .addColumn('requested_by', 'text', (c) => c.notNull())
                .addColumn('picked_at', 'bigint')
                .execute();

            await db.schema
                .createTable('scheduler_lease')
                .ifNotExists()
                .addColumn('name', 'text', (c) => c.primaryKey())
                .addColumn('holder', 'text', (c) => c.notNull())
                .addColumn('expires_at', 'bigint', (c) => c.notNull())
                .addColumn('heartbeat_at', 'bigint', (c) => c.notNull())
                .addColumn('started_at', 'bigint', (c) => c.notNull())
                .execute();

            await serial('audit')
                .addColumn('at', 'bigint', (c) => c.notNull())
                .addColumn('actor', 'text', (c) => c.notNull())
                .addColumn('action', 'text', (c) => c.notNull())
                .addColumn('detail', 'text')
                .execute();
        },
    },
];

export async function migrate(db: Db, dialect: Dialect) {
    await db.schema
        .createTable('schema_migrations')
        .ifNotExists()
        .addColumn('version', 'integer', (c) => c.primaryKey())
        .addColumn('name', 'text', (c) => c.notNull())
        .addColumn('applied_at', 'bigint', (c) => c.notNull())
        .execute();
    const rows = await sql<{ version: number }>`select version from schema_migrations`.execute(db);
    const applied = new Set(rows.rows.map((row) => Number(row.version)));
    for (const migration of MIGRATIONS) {
        if (applied.has(migration.version)) continue;
        await migration.up(db, dialect);
        await sql`insert into schema_migrations (version, name, applied_at) values (${migration.version}, ${migration.name}, ${Date.now()}) on conflict (version) do nothing`.execute(db);
    }
}
