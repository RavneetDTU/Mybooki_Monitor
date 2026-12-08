import { sql } from 'kysely';
import type { CheckDefinition } from '../checks/types.js';
import type { Db } from '../db/index.js';
import type { CheckStateTable } from '../db/schema.js';
import type { ServiceDefinition } from '../registry/services.js';
import type { ExecutionResult } from './runner.js';

export const HOUR = 3600_000;

export function hourStart(ms: number) {
    return Math.floor(ms / HOUR) * HOUR;
}

export async function syncRegistry(db: Db, services: ServiceDefinition[], checks: CheckDefinition[], now = Date.now()) {
    for (const service of services) {
        const row = {
            id: service.id,
            name: service.name,
            provider: service.provider,
            category: service.category,
            group_name: service.group,
            criticality: service.criticality,
            description: service.description,
            impact: service.impact,
            sources_json: JSON.stringify(service.sources),
            updated_at: now,
        };
        const { id: _id, ...update } = row;
        await db.insertInto('services').values(row).onConflict((oc) => oc.column('id').doUpdateSet(update)).execute();
    }
    for (const check of checks) {
        const row = {
            id: check.id,
            service_id: check.serviceId,
            name: check.name,
            description: check.description,
            kind: check.kind,
            strategy: check.strategy,
            method: check.method,
            endpoint: check.endpoint,
            auth: check.auth,
            expected: check.expected,
            coverage_json: JSON.stringify(check.coverage),
            limitations_json: JSON.stringify(check.limitations),
            default_interval_sec: check.defaultIntervalSec,
            min_interval_sec: check.minIntervalSec,
            default_timeout_ms: check.defaultTimeoutMs,
            latency_threshold_ms: check.latencyThresholdMs,
            cost: check.cost,
            cost_note: check.costNote,
            side_effects: check.sideEffects,
            side_effect_note: check.sideEffectNote ?? null,
            requests_per_run: check.requestsPerRun,
            provider: check.provider,
            default_enabled: check.defaultEnabled === false ? 0 : 1,
            updated_at: now,
        };
        const { id: _id, ...update } = row;
        await db.insertInto('checks').values(row).onConflict((oc) => oc.column('id').doUpdateSet(update)).execute();
    }
}

export async function getState(db: Db, checkId: string) {
    return db.selectFrom('check_state').selectAll().where('check_id', '=', checkId).executeTakeFirst();
}

export async function upsertState(db: Db, checkId: string, values: Partial<Omit<CheckStateTable, 'check_id'>>, now = Date.now()) {
    const insert: CheckStateTable = {
        check_id: checkId,
        status: 'unknown',
        message: null,
        config_status: 'ready',
        config_detail: null,
        last_result_id: null,
        last_started_at: null,
        last_finished_at: null,
        last_success_at: null,
        last_failure_at: null,
        consecutive_failures: 0,
        consecutive_successes: 0,
        next_run_at: null,
        backoff_until: null,
        latency_ms: null,
        http_status: null,
        error_category: null,
        updated_at: now,
        ...values,
    };
    await db
        .insertInto('check_state')
        .values(insert)
        .onConflict((oc) => oc.column('check_id').doUpdateSet({ ...values, updated_at: now }))
        .execute();
}

export interface PersistOutcome {
    resultId: number;
    consecutiveFailures: number;
    consecutiveSuccesses: number;
}

/** Writes the raw result, the hourly rollup and the current state for one execution. */
export async function persistResult(
    db: Db,
    check: CheckDefinition,
    result: ExecutionResult,
    options: { trigger: string; instanceId: string; nextRunAt: number | null; backoffUntil: number | null; isFailure: boolean },
): Promise<PersistOutcome> {
    const previous = await getState(db, check.id);
    const inserted = await db
        .insertInto('check_results')
        .values({
            check_id: check.id,
            service_id: check.serviceId,
            started_at: result.startedAt,
            finished_at: result.finishedAt,
            latency_ms: Math.round(result.latencyMs),
            status: result.status,
            http_status: result.httpStatus ?? null,
            error_category: result.errorCategory ?? null,
            message: result.message,
            validations_json: result.validations?.length ? JSON.stringify(result.validations) : null,
            metrics_json: result.metrics ? JSON.stringify(result.metrics) : null,
            attempts: result.attempts,
            trigger: options.trigger,
            instance_id: options.instanceId,
        })
        .returning('id')
        .executeTakeFirstOrThrow();

    const up = result.status === 'operational' || result.status === 'degraded' ? 1 : 0;
    const deg = result.status === 'degraded' ? 1 : 0;
    const latency = Math.round(result.latencyMs);
    await db
        .insertInto('check_rollups')
        .values({ check_id: check.id, hour_start: hourStart(result.startedAt), total: 1, up_count: up, degraded_count: deg, down_count: 1 - up, latency_sum: latency, latency_max: latency })
        .onConflict((oc) =>
            oc.columns(['check_id', 'hour_start']).doUpdateSet((eb) => ({
                total: eb('check_rollups.total', '+', 1),
                up_count: eb('check_rollups.up_count', '+', up),
                degraded_count: eb('check_rollups.degraded_count', '+', deg),
                down_count: eb('check_rollups.down_count', '+', 1 - up),
                latency_sum: eb('check_rollups.latency_sum', '+', latency),
                latency_max: sql<number>`case when ${sql.ref('check_rollups.latency_max')} > ${latency} then ${sql.ref('check_rollups.latency_max')} else ${latency} end`,
            })),
        )
        .execute();

    const consecutiveFailures = options.isFailure ? (previous?.consecutive_failures ?? 0) + 1 : 0;
    const consecutiveSuccesses = options.isFailure ? 0 : (previous?.consecutive_successes ?? 0) + 1;
    await upsertState(db, check.id, {
        status: result.status,
        message: result.message,
        config_status: 'ready',
        config_detail: null,
        last_result_id: inserted.id,
        last_started_at: result.startedAt,
        last_finished_at: result.finishedAt,
        last_success_at: result.status === 'operational' ? result.finishedAt : previous?.last_success_at ?? null,
        last_failure_at: options.isFailure ? result.finishedAt : previous?.last_failure_at ?? null,
        consecutive_failures: consecutiveFailures,
        consecutive_successes: consecutiveSuccesses,
        next_run_at: options.nextRunAt,
        backoff_until: options.backoffUntil,
        latency_ms: latency,
        http_status: result.httpStatus ?? null,
        error_category: result.errorCategory ?? null,
    });
    return { resultId: inserted.id, consecutiveFailures, consecutiveSuccesses };
}

/** Stops checks that are no longer in the registry and closes incidents they left open. */
export async function retireUnmonitored(db: Db, activeCheckIds: readonly string[], now = Date.now()) {
    const active = new Set(activeCheckIds);
    const states = await db.selectFrom('check_state').select(['check_id', 'config_status']).execute();
    const retire = states.filter((row) => !active.has(row.check_id) && row.config_status !== 'disabled').map((row) => row.check_id);
    if (retire.length) {
        await db
            .updateTable('check_state')
            .set({
                status: 'disabled',
                config_status: 'disabled',
                config_detail: 'Removed from monitoring',
                message: 'This check is no longer monitored',
                next_run_at: null,
                updated_at: now,
            })
            .where('check_id', 'in', retire)
            .execute();
    }
    const open = await db.selectFrom('incidents').select(['id', 'check_id']).where('status', '=', 'open').execute();
    const closeIds = open.filter((row) => !active.has(row.check_id)).map((row) => row.id);
    if (closeIds.length) {
        await db
            .updateTable('incidents')
            .set({ status: 'resolved', resolved_at: now, last_message: 'Monitoring stopped: this check was removed' })
            .where('id', 'in', closeIds)
            .execute();
    }
    return { retiredChecks: retire.length, closedIncidents: closeIds.length };
}

export async function applyRetention(db: Db, rawDays: number, rollupDays: number, now = Date.now()) {
    const raw = await db.deleteFrom('check_results').where('started_at', '<', now - rawDays * 86400_000).executeTakeFirst();
    const rollups = await db.deleteFrom('check_rollups').where('hour_start', '<', now - rollupDays * 86400_000).executeTakeFirst();
    await db.deleteFrom('alerts').where('created_at', '<', now - rollupDays * 86400_000).execute();
    await db.deleteFrom('audit').where('at', '<', now - rollupDays * 86400_000).execute();
    await db.deleteFrom('run_requests').where('requested_at', '<', now - 86400_000).execute();
    return { raw: Number(raw.numDeletedRows), rollups: Number(rollups.numDeletedRows) };
}
