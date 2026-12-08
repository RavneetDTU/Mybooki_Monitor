import type { MonitorEnv } from '../config/env.js';
import type { CheckDefinition, CheckDeps } from '../checks/types.js';
import type { Db } from '../db/index.js';
import { logger } from '../lib/logger.js';
import type { ServiceDefinition } from '../registry/services.js';
import { resolveAll, type EffectiveCheck } from './effective.js';
import { IncidentManager, isFailure } from './incidents.js';
import { executeCheck, type ExecutionResult } from './runner.js';
import type { SettingsStore } from './settings.js';
import { applyRetention, persistResult, upsertState } from './store.js';

export const LEASE_NAME = 'scheduler';
export const LEASE_TTL_MS = 20_000;
const TICK_MS = 1000;

export interface SchedulerOptions {
    db: Db;
    env: MonitorEnv;
    checks: CheckDefinition[];
    services: ServiceDefinition[];
    deps: CheckDeps;
    settings: SettingsStore;
    incidents: IncidentManager;
    instanceId: string;
    maxConcurrency: number;
    now?: () => number;
    onResult?: (checkId: string, result: ExecutionResult) => void;
}

export class Scheduler {
    private timer: NodeJS.Timeout | null = null;
    private currentTick: Promise<void> | null = null;
    private stopped = false;
    private leader = false;
    private readonly inFlight = new Map<string, Promise<void>>();
    private effective = new Map<string, EffectiveCheck>();
    private lastConfigLoad = 0;
    private lastRetention = 0;
    private lastEscalation = 0;
    private readonly shutdown = new AbortController();
    private readonly now: () => number;
    private readonly serviceById: Map<string, ServiceDefinition>;
    private readonly checkById: Map<string, CheckDefinition>;

    constructor(private readonly options: SchedulerOptions) {
        this.now = options.now ?? Date.now;
        this.serviceById = new Map(options.services.map((service) => [service.id, service]));
        this.checkById = new Map(options.checks.map((check) => [check.id, check]));
    }

    get isLeader() {
        return this.leader;
    }

    get runningChecks() {
        return [...this.inFlight.keys()];
    }

    start() {
        if (this.timer) return;
        this.timer = setInterval(() => void this.tick(), TICK_MS);
        void this.tick();
        logger.info('scheduler started', { instance: this.options.instanceId, concurrency: this.options.maxConcurrency });
    }

    async stop() {
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        this.stopped = true;
        this.shutdown.abort();
        if (this.currentTick) await this.currentTick;
        await Promise.allSettled([...this.inFlight.values()]);
        if (this.leader) {
            await this.options.db.deleteFrom('scheduler_lease').where('name', '=', LEASE_NAME).where('holder', '=', this.options.instanceId).execute().catch(() => undefined);
        }
        this.leader = false;
    }

    /** Single-leader lease so two instances never run the same schedule. */
    async acquireLease(): Promise<boolean> {
        const { db, instanceId } = this.options;
        const now = this.now();
        const updated = await db
            .updateTable('scheduler_lease')
            .set({ holder: instanceId, expires_at: now + LEASE_TTL_MS, heartbeat_at: now })
            .where('name', '=', LEASE_NAME)
            .where((eb) => eb.or([eb('holder', '=', instanceId), eb('expires_at', '<', now)]))
            .executeTakeFirst();
        if (Number(updated.numUpdatedRows) > 0) {
            if (!this.leader) {
                await db.updateTable('scheduler_lease').set({ started_at: now }).where('name', '=', LEASE_NAME).execute();
            }
            return true;
        }
        const inserted = await db
            .insertInto('scheduler_lease')
            .values({ name: LEASE_NAME, holder: instanceId, expires_at: now + LEASE_TTL_MS, heartbeat_at: now, started_at: now })
            .onConflict((oc) => oc.column('name').doNothing())
            .executeTakeFirst();
        return Number(inserted.numInsertedOrUpdatedRows ?? 0) > 0;
    }

    tick(): Promise<void> {
        if (this.stopped) return Promise.resolve();
        if (!this.currentTick) this.currentTick = this.runTick().finally(() => (this.currentTick = null));
        return this.currentTick;
    }

    private async runTick() {
        try {
            const wasLeader = this.leader;
            this.leader = await this.acquireLease();
            if (!this.leader) {
                if (wasLeader) logger.warn('scheduler lease lost', { instance: this.options.instanceId });
                return;
            }
            if (!wasLeader) {
                logger.info('scheduler lease acquired', { instance: this.options.instanceId });
                await this.loadConfig(true);
            } else if (this.now() - this.lastConfigLoad > 5000) {
                await this.loadConfig(false);
            }

            const settings = await this.options.settings.get();
            await this.processRunRequests();
            if (!settings.monitoring.paused) await this.runDue();

            if (this.now() - this.lastEscalation > 30_000) {
                this.lastEscalation = this.now();
                await this.options.incidents.escalate((checkId) => {
                    const check = this.checkById.get(checkId);
                    return { check, service: check ? this.serviceById.get(check.serviceId) : undefined };
                });
            }
            if (this.now() - this.lastRetention > 3600_000) {
                this.lastRetention = this.now();
                const removed = await applyRetention(this.options.db, settings.retention.rawDays, settings.retention.rollupDays, this.now());
                if (removed.raw || removed.rollups) logger.info('retention applied', removed);
            }
        } catch (error) {
            logger.error('scheduler tick failed', { error: error instanceof Error ? error.message : String(error) });
        }
    }

    /** Recomputes configuration state; on becoming leader also seeds the first run time of every ready check. */
    private async loadConfig(initial: boolean) {
        const { db, env, checks } = this.options;
        const resolved = await resolveAll(db, checks, env);
        const states = new Map((await db.selectFrom('check_state').selectAll().execute()).map((row) => [row.check_id, row]));
        const now = this.now();
        let stagger = 0;
        for (const entry of resolved) {
            const id = entry.definition.id;
            const previous = this.effective.get(id);
            const state = states.get(id);
            if (entry.configStatus !== 'ready') {
                const status = entry.configStatus;
                if (!state || state.config_status !== status || state.config_detail !== entry.configDetail) {
                    await upsertState(db, id, { status, message: entry.configDetail, config_status: status, config_detail: entry.configDetail, next_run_at: null, consecutive_failures: 0, consecutive_successes: 0 }, now);
                    await this.options.incidents.closeForInactive(entry.definition, this.serviceById.get(entry.definition.serviceId), entry.configDetail ?? status);
                }
                continue;
            }
            const becameReady = !state || state.config_status !== 'ready' || (previous && previous.configStatus !== 'ready');
            const intervalChanged = previous && previous.intervalSec !== entry.intervalSec;
            let nextRunAt = state?.next_run_at ?? null;
            if (becameReady || nextRunAt == null) {
                nextRunAt = now + stagger;
                stagger += 400;
            } else if (initial && entry.definition.cost === 'free') {
                nextRunAt = Math.min(nextRunAt, now + stagger);
                stagger += 400;
            } else if (intervalChanged && state?.last_started_at) {
                nextRunAt = state.last_started_at + entry.intervalSec * 1000;
            }
            if (!state || becameReady || nextRunAt !== state.next_run_at) {
                await upsertState(
                    db,
                    id,
                    becameReady
                        ? { status: state?.config_status === 'ready' ? state.status : 'unknown', message: state?.config_status === 'ready' ? state.message : 'Waiting for first check', config_status: 'ready', config_detail: null, next_run_at: nextRunAt }
                        : { next_run_at: nextRunAt },
                    now,
                );
            }
        }
        this.effective = new Map(resolved.map((entry) => [entry.definition.id, entry]));
        this.lastConfigLoad = now;
    }

    private async processRunRequests() {
        const { db } = this.options;
        const requests = await db.selectFrom('run_requests').selectAll().where('picked_at', 'is', null).orderBy('id').limit(20).execute();
        for (const request of requests) {
            const claimed = await db.updateTable('run_requests').set({ picked_at: this.now() }).where('id', '=', request.id).where('picked_at', 'is', null).executeTakeFirst();
            if (Number(claimed.numUpdatedRows) === 0) continue;
            const entry = this.effective.get(request.check_id);
            if (!entry || entry.configStatus !== 'ready' || this.inFlight.has(request.check_id)) continue;
            this.launch(entry, 'manual');
        }
    }

    private async runDue() {
        const { db, maxConcurrency } = this.options;
        if (this.inFlight.size >= maxConcurrency) return;
        const now = this.now();
        const due = await db
            .selectFrom('check_state')
            .select(['check_id', 'next_run_at', 'backoff_until'])
            .where('config_status', '=', 'ready')
            .where('next_run_at', '<=', now)
            .orderBy('next_run_at')
            .execute();
        for (const row of due) {
            if (this.inFlight.size >= maxConcurrency) break;
            if (this.inFlight.has(row.check_id)) continue;
            if (row.backoff_until && row.backoff_until > now) continue;
            const entry = this.effective.get(row.check_id);
            if (!entry || entry.configStatus !== 'ready') continue;
            this.launch(entry, 'schedule');
        }
    }

    private launch(entry: EffectiveCheck, trigger: 'schedule' | 'manual') {
        const id = entry.definition.id;
        const task = this.runOne(entry, trigger)
            .catch((error) => logger.error('check execution failed', { check: id, error: error instanceof Error ? error.message : String(error) }))
            .finally(() => this.inFlight.delete(id));
        this.inFlight.set(id, task);
    }

    /** Executes one check and persists result, rollup, state and incident transitions. */
    async runOne(entry: EffectiveCheck, trigger: 'schedule' | 'manual' | 'test') {
        const { db, env, deps, instanceId } = this.options;
        const definition = entry.definition;
        // Push the schedule forward before running so a crash mid-check cannot cause a tight retry loop.
        await upsertState(db, definition.id, { next_run_at: this.now() + entry.intervalSec * 1000 });
        const result = await executeCheck(definition, {
            env,
            deps,
            timeoutMs: entry.timeoutMs,
            latencyThresholdMs: entry.latencyThresholdMs,
            now: this.now,
            shutdownSignal: this.shutdown.signal,
        });
        if (this.shutdown.signal.aborted) return;
        const settings = await this.options.settings.get();
        const failing = isFailure(result.status, settings);
        const nextRunAt = result.startedAt + entry.intervalSec * 1000;
        const backoffUntil = result.retryAfterSec ? result.finishedAt + result.retryAfterSec * 1000 : null;
        const persisted = await persistResult(db, definition, result, {
            trigger,
            instanceId,
            nextRunAt: backoffUntil ? Math.max(nextRunAt, backoffUntil) : nextRunAt,
            backoffUntil,
            isFailure: failing,
        });
        await this.options.incidents.onResult({
            check: definition,
            service: this.serviceById.get(definition.serviceId),
            status: result.status,
            message: result.message,
            at: result.finishedAt,
            consecutiveFailures: persisted.consecutiveFailures,
            consecutiveSuccesses: persisted.consecutiveSuccesses,
        });
        this.options.onResult?.(definition.id, result);
    }

    /** Test hook: runs a check immediately regardless of schedule. */
    async runNow(checkId: string, trigger: 'manual' | 'test' = 'test') {
        if (!this.effective.size) await this.loadConfig(true);
        const entry = this.effective.get(checkId);
        if (!entry) throw new Error(`Unknown check ${checkId}`);
        await this.runOne(entry, trigger);
    }
}
