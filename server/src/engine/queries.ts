import type { MonitorEnv } from '../config/env.js';
import type { CheckDefinition, Status } from '../checks/types.js';
import type { Db } from '../db/index.js';
import type { CheckStateTable } from '../db/schema.js';
import { API_INVENTORY, PROPOSED_HEALTH_CHECKS } from '../registry/apis.js';
import { FEATURES } from '../registry/features.js';
import { SERVICES, type ServiceDefinition } from '../registry/services.js';
import { resolveAll, staleAfterMs, type EffectiveCheck } from './effective.js';
import { LEASE_NAME } from './scheduler.js';
import { HOUR } from './store.js';

export const RANGES = { '1h': HOUR, '24h': 24 * HOUR, '7d': 7 * 24 * HOUR, '30d': 30 * 24 * HOUR } as const;
export type RangeKey = keyof typeof RANGES;

const SEVERITY: Record<string, number> = { down: 6, auth_failed: 5, stale: 4, degraded: 3, unknown: 2, operational: 1 };

export interface CheckView {
    id: string;
    serviceId: string;
    name: string;
    description: string;
    provider: string;
    kind: string;
    strategy: string;
    method: string;
    endpoint: string;
    auth: string;
    expected: string;
    coverage: string[];
    limitations: string[];
    cost: string;
    costNote: string;
    sideEffects: string;
    sideEffectNote: string | null;
    requestsPerRun: number;
    status: Status;
    message: string | null;
    configStatus: string;
    configDetail: string | null;
    missing: string[];
    enabled: boolean;
    defaultEnabled: boolean;
    intervalSec: number;
    defaultIntervalSec: number;
    minIntervalSec: number;
    timeoutMs: number;
    latencyThresholdMs: number;
    overridden: boolean;
    lastCheckedAt: number | null;
    lastSuccessAt: number | null;
    lastFailureAt: number | null;
    nextRunAt: number | null;
    latencyMs: number | null;
    httpStatus: number | null;
    errorCategory: string | null;
    consecutiveFailures: number;
    running: boolean;
}

export function effectiveStatus(entry: EffectiveCheck, state: CheckStateTable | undefined, now: number): Status {
    if (entry.configStatus !== 'ready') return entry.configStatus;
    if (!state || !state.last_finished_at || state.config_status !== 'ready') return 'unknown';
    if (now - state.last_finished_at > staleAfterMs(entry)) return 'stale';
    return state.status as Status;
}

export function aggregateStatus(statuses: Status[]): Status {
    const active = statuses.filter((status) => status !== 'not_configured' && status !== 'disabled');
    if (!active.length) {
        if (!statuses.length) return 'unknown';
        return statuses.every((status) => status === 'disabled') ? 'disabled' : 'not_configured';
    }
    return active.reduce((worst, status) => ((SEVERITY[status] ?? 0) > (SEVERITY[worst] ?? 0) ? status : worst), active[0]);
}

const NON_P0_PROBLEMS = new Set<Status>(['down', 'auth_failed', 'degraded', 'stale']);

/** P0 services set the headline; a problem in a lower-criticality service caps it at degraded. */
export function overallStatus(services: { criticality: string; status: Status }[]): Status {
    const core = aggregateStatus(services.filter((s) => s.criticality === 'P0').map((s) => s.status));
    const othersFailing = services.some((s) => s.criticality !== 'P0' && NON_P0_PROBLEMS.has(s.status));
    if (othersFailing && (SEVERITY[core] ?? 0) < (SEVERITY.degraded ?? 0)) return 'degraded';
    return core;
}

export class Queries {
    constructor(
        private readonly db: Db,
        private readonly env: MonitorEnv,
        private readonly checks: CheckDefinition[],
        private readonly runningChecks: () => string[] = () => [],
        private readonly now: () => number = Date.now,
    ) {}

    async checkViews(): Promise<CheckView[]> {
        const [resolved, states] = await Promise.all([resolveAll(this.db, this.checks, this.env), this.db.selectFrom('check_state').selectAll().execute()]);
        const stateById = new Map(states.map((row) => [row.check_id, row]));
        const running = new Set(this.runningChecks());
        const now = this.now();
        return resolved.map((entry) => {
            const d = entry.definition;
            const state = stateById.get(d.id);
            const status = effectiveStatus(entry, state, now);
            const ready = entry.configStatus === 'ready';
            return {
                id: d.id,
                serviceId: d.serviceId,
                name: d.name,
                description: d.description,
                provider: d.provider,
                kind: d.kind,
                strategy: d.strategy,
                method: d.method,
                endpoint: d.endpoint,
                auth: d.auth,
                expected: d.expected,
                coverage: d.coverage,
                limitations: d.limitations,
                cost: d.cost,
                costNote: d.costNote,
                sideEffects: d.sideEffects,
                sideEffectNote: d.sideEffectNote ?? null,
                requestsPerRun: d.requestsPerRun,
                status,
                message: ready ? (status === 'stale' ? `No result since ${state?.last_finished_at ? new Date(state.last_finished_at).toISOString() : 'start'}; scheduler may be stopped` : state?.message ?? null) : entry.configDetail,
                configStatus: entry.configStatus,
                configDetail: entry.configDetail,
                missing: entry.missing,
                enabled: entry.enabled,
                defaultEnabled: d.defaultEnabled !== false,
                intervalSec: entry.intervalSec,
                defaultIntervalSec: d.defaultIntervalSec,
                minIntervalSec: d.minIntervalSec,
                timeoutMs: entry.timeoutMs,
                latencyThresholdMs: entry.latencyThresholdMs,
                overridden: entry.overridden,
                lastCheckedAt: ready ? state?.last_finished_at ?? null : null,
                lastSuccessAt: state?.last_success_at ?? null,
                lastFailureAt: state?.last_failure_at ?? null,
                nextRunAt: ready ? state?.next_run_at ?? null : null,
                latencyMs: ready ? state?.latency_ms ?? null : null,
                httpStatus: ready ? state?.http_status ?? null : null,
                errorCategory: ready ? state?.error_category ?? null : null,
                consecutiveFailures: state?.consecutive_failures ?? 0,
                running: running.has(d.id),
            };
        });
    }

    async uptimeByCheck(range: RangeKey) {
        const since = this.now() - RANGES[range];
        const map = new Map<string, { total: number; up: number; latencySum: number }>();
        if (range === '1h') {
            const rows = await this.db
                .selectFrom('check_results')
                .select((eb) => ['check_id', eb.fn.countAll<number>().as('total'), eb.fn.sum<number>('latency_ms').as('latency_sum')])
                .select((eb) => eb.fn.sum<number>(eb.case().when('status', 'in', ['operational', 'degraded']).then(1).else(0).end()).as('up'))
                .where('started_at', '>=', since)
                .groupBy('check_id')
                .execute();
            for (const row of rows) map.set(row.check_id, { total: Number(row.total), up: Number(row.up), latencySum: Number(row.latency_sum) });
        } else {
            const rows = await this.db
                .selectFrom('check_rollups')
                .select((eb) => ['check_id', eb.fn.sum<number>('total').as('total'), eb.fn.sum<number>('up_count').as('up'), eb.fn.sum<number>('latency_sum').as('latency_sum')])
                .where('hour_start', '>=', since - (since % HOUR))
                .groupBy('check_id')
                .execute();
            for (const row of rows) map.set(row.check_id, { total: Number(row.total), up: Number(row.up), latencySum: Number(row.latency_sum) });
        }
        return map;
    }

    async scheduler() {
        const lease = await this.db.selectFrom('scheduler_lease').selectAll().where('name', '=', LEASE_NAME).executeTakeFirst();
        const now = this.now();
        const healthy = Boolean(lease && lease.expires_at > now && now - lease.heartbeat_at < 15_000);
        return {
            healthy,
            leader: lease?.holder ?? null,
            heartbeatAt: lease?.heartbeat_at ?? null,
            startedAt: lease?.started_at ?? null,
            ageMs: lease ? now - lease.heartbeat_at : null,
        };
    }

    /** Monitor self-health: scheduler heartbeat, last cycle, overdue, failing and stale checks. */
    async selfHealth() {
        const [scheduler, views, last] = await Promise.all([
            this.scheduler(),
            this.checkViews(),
            this.db.selectFrom('check_results').select(['finished_at']).orderBy('id', 'desc').limit(1).executeTakeFirst(),
        ]);
        const now = this.now();
        const ready = views.filter((v) => v.configStatus === 'ready');
        return {
            ...scheduler,
            lastResultAt: last?.finished_at ?? null,
            activeChecks: ready.length,
            pendingChecks: ready.filter((v) => v.nextRunAt != null && v.nextRunAt < now - 60_000).map((v) => v.id),
            failingChecks: ready.filter((v) => v.status === 'down' || v.status === 'auth_failed').map((v) => v.id),
            staleChecks: ready.filter((v) => v.status === 'stale').map((v) => v.id),
            runningChecks: views.filter((v) => v.running).map((v) => v.id),
        };
    }

    async overview() {
        const [views, uptime24, scheduler, openIncidents, lastResult] = await Promise.all([
            this.checkViews(),
            this.uptimeByCheck('24h'),
            this.scheduler(),
            this.db.selectFrom('incidents').select((eb) => eb.fn.countAll<number>().as('n')).where('status', '=', 'open').executeTakeFirst(),
            this.db.selectFrom('check_results').select(['started_at', 'finished_at']).orderBy('id', 'desc').limit(1).executeTakeFirst(),
        ]);
        const services = this.serviceSummaries(views, uptime24);
        const counts: Record<string, number> = {};
        for (const service of services) counts[service.status] = (counts[service.status] ?? 0) + 1;
        const ready = views.filter((view) => view.configStatus === 'ready' && view.nextRunAt);
        const nextRunAt = ready.length ? Math.min(...ready.map((view) => view.nextRunAt!)) : null;
        const activeIds = new Set(this.checks.map((check) => check.id));
        let total = 0;
        let up = 0;
        for (const [id, value] of uptime24) {
            if (!activeIds.has(id)) continue;
            total += value.total;
            up += value.up;
        }
        return {
            generatedAt: this.now(),
            overall: overallStatus(services),
            counts,
            checkCounts: {
                total: views.length,
                active: views.filter((v) => v.configStatus === 'ready').length,
                notConfigured: views.filter((v) => v.configStatus === 'not_configured').length,
                disabled: views.filter((v) => v.configStatus === 'disabled').length,
            },
            openIncidents: Number(openIncidents?.n ?? 0),
            uptime24h: total ? up / total : null,
            scheduler: { ...scheduler, nextRunAt, lastRunAt: lastResult?.finished_at ?? null, intervalSec: 60 },
            services,
        };
    }

    serviceSummaries(views: CheckView[], uptime: Map<string, { total: number; up: number; latencySum: number }>) {
        return SERVICES.map((service) => this.serviceSummary(service, views.filter((view) => view.serviceId === service.id), uptime));
    }

    private serviceSummary(service: ServiceDefinition, checks: CheckView[], uptime: Map<string, { total: number; up: number; latencySum: number }>) {
        let total = 0;
        let up = 0;
        for (const check of checks) {
            const u = uptime.get(check.id);
            if (u) {
                total += u.total;
                up += u.up;
            }
        }
        const active = checks.filter((c) => c.configStatus === 'ready' && c.latencyMs != null);
        const lastCheckedAt = checks.reduce<number | null>((max, c) => (c.lastCheckedAt && (!max || c.lastCheckedAt > max) ? c.lastCheckedAt : max), null);
        const worst = checks
            .filter((c) => !['operational', 'not_configured', 'disabled', 'unknown'].includes(c.status))
            .sort((a, b) => (SEVERITY[b.status] ?? 0) - (SEVERITY[a.status] ?? 0))[0];
        const notConfigured = checks.find((c) => c.configStatus === 'not_configured');
        return {
            id: service.id,
            name: service.name,
            provider: service.provider,
            category: service.category,
            group: service.group,
            criticality: service.criticality,
            description: service.description,
            impact: service.impact,
            sources: service.sources,
            status: aggregateStatus(checks.map((c) => c.status)),
            message: worst ? `${worst.name}: ${worst.message ?? worst.status}` : notConfigured && checks.every((c) => c.configStatus !== 'ready') ? notConfigured.configDetail : null,
            checkCount: checks.length,
            activeChecks: checks.filter((c) => c.configStatus === 'ready').length,
            latencyMs: active.length ? Math.round(active.reduce((sum, c) => sum + (c.latencyMs ?? 0), 0) / active.length) : null,
            uptime24h: total ? up / total : null,
            lastCheckedAt,
            features: FEATURES.filter((f) => f.requires.includes(service.id) || f.supports.includes(service.id)).map((f) => ({ id: f.id, name: f.name, required: f.requires.includes(service.id) })),
        };
    }

    async services() {
        const [views, uptime] = await Promise.all([this.checkViews(), this.uptimeByCheck('24h')]);
        return this.serviceSummaries(views, uptime).map((summary) => ({ ...summary, checks: views.filter((v) => v.serviceId === summary.id) }));
    }

    async serviceDetail(id: string) {
        const service = SERVICES.find((s) => s.id === id);
        if (!service) return null;
        const views = (await this.checkViews()).filter((v) => v.serviceId === id);
        const uptimes = Object.fromEntries(
            await Promise.all(
                (Object.keys(RANGES) as RangeKey[]).map(async (range) => {
                    const map = await this.uptimeByCheck(range);
                    let total = 0;
                    let up = 0;
                    for (const view of views) {
                        const u = map.get(view.id);
                        if (u) {
                            total += u.total;
                            up += u.up;
                        }
                    }
                    return [range, total ? up / total : null];
                }),
            ),
        );
        const uptime24 = await this.uptimeByCheck('24h');
        const ids = views.map((v) => v.id);
        const [recent, incidents] = await Promise.all([
            ids.length ? this.db.selectFrom('check_results').selectAll().where('check_id', 'in', ids).orderBy('id', 'desc').limit(50).execute() : [],
            this.db.selectFrom('incidents').selectAll().where('service_id', '=', id).orderBy('id', 'desc').limit(20).execute(),
        ]);
        return {
            ...this.serviceSummary(service, views, uptime24),
            uptime: uptimes,
            checks: views,
            apis: API_INVENTORY.filter((api) => api.serviceId === id),
            recentResults: recent.map(mapResult),
            incidents,
        };
    }

    /** Time series for charts. 1h and 24h come from raw results, 7d and 30d from hourly rollups. */
    async series(range: RangeKey, filter: { serviceId?: string; checkId?: string }) {
        const now = this.now();
        const since = now - RANGES[range];
        const bucketMs = range === '1h' ? 60_000 : range === '24h' ? 15 * 60_000 : range === '7d' ? HOUR : 6 * HOUR;
        const checkIds = filter.checkId ? [filter.checkId] : filter.serviceId ? this.checks.filter((c) => c.serviceId === filter.serviceId).map((c) => c.id) : this.checks.map((c) => c.id);
        const buckets = new Map<number, { total: number; up: number; down: number; degraded: number; latencySum: number; latencyMax: number }>();
        const add = (t: number, total: number, up: number, degradedCount: number, latencySum: number, latencyMax: number) => {
            const key = Math.floor(t / bucketMs) * bucketMs;
            const b = buckets.get(key) ?? { total: 0, up: 0, down: 0, degraded: 0, latencySum: 0, latencyMax: 0 };
            b.total += total;
            b.up += up;
            b.down += total - up;
            b.degraded += degradedCount;
            b.latencySum += latencySum;
            b.latencyMax = Math.max(b.latencyMax, latencyMax);
            buckets.set(key, b);
        };
        if (range === '1h' || range === '24h') {
            let query = this.db.selectFrom('check_results').select(['started_at', 'status', 'latency_ms']).where('started_at', '>=', since);
            if (checkIds) query = checkIds.length ? query.where('check_id', 'in', checkIds) : query.where('check_id', '=', '__none__');
            for (const row of await query.execute()) {
                const up = row.status === 'operational' || row.status === 'degraded' ? 1 : 0;
                add(row.started_at, 1, up, row.status === 'degraded' ? 1 : 0, row.latency_ms, row.latency_ms);
            }
        } else {
            let query = this.db.selectFrom('check_rollups').selectAll().where('hour_start', '>=', since - (since % HOUR));
            if (checkIds) query = checkIds.length ? query.where('check_id', 'in', checkIds) : query.where('check_id', '=', '__none__');
            for (const row of await query.execute()) add(row.hour_start, row.total, row.up_count, row.degraded_count, row.latency_sum, row.latency_max);
        }
        const points = [...buckets.entries()]
            .sort(([a], [b]) => a - b)
            .map(([t, b]) => ({ t, total: b.total, uptime: b.total ? b.up / b.total : null, avgLatencyMs: b.total ? Math.round(b.latencySum / b.total) : null, maxLatencyMs: b.latencyMax, down: b.down, degraded: b.degraded }));
        const total = points.reduce((s, p) => s + p.total, 0);
        const up = points.reduce((s, p) => s + (p.uptime ?? 0) * p.total, 0);
        return { range, bucketMs, since, until: now, points, uptime: total ? up / total : null, samples: total };
    }

    async logs(filter: { status?: string; serviceId?: string; checkId?: string; before?: number; limit?: number; trigger?: string }) {
        const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
        let query = this.db.selectFrom('check_results').selectAll().orderBy('id', 'desc').limit(limit + 1);
        if (filter.status) query = query.where('status', '=', filter.status);
        if (filter.serviceId) query = query.where('service_id', '=', filter.serviceId);
        if (filter.checkId) query = query.where('check_id', '=', filter.checkId);
        if (filter.trigger) query = query.where('trigger', '=', filter.trigger);
        if (filter.before) query = query.where('id', '<', filter.before);
        const rows = await query.execute();
        const page = rows.slice(0, limit).map(mapResult);
        return { items: page, nextBefore: rows.length > limit ? page[page.length - 1].id : null };
    }

    async incidents(filter: { status?: string; limit?: number; before?: number }) {
        const limit = Math.min(200, Math.max(1, filter.limit ?? 50));
        let query = this.db.selectFrom('incidents').selectAll().orderBy('id', 'desc').limit(limit + 1);
        if (filter.status) query = query.where('status', '=', filter.status);
        if (filter.before) query = query.where('id', '<', filter.before);
        const rows = await query.execute();
        const page = rows.slice(0, limit);
        const ids = page.map((r) => r.id);
        const alerts = ids.length ? await this.db.selectFrom('alerts').selectAll().where('incident_id', 'in', ids).orderBy('id').execute() : [];
        const checkName = new Map(this.checks.map((c) => [c.id, c.name]));
        return {
            items: page.map((row) => ({
                ...row,
                checkName: checkName.get(row.check_id) ?? row.check_id,
                serviceName: SERVICES.find((s) => s.id === row.service_id)?.name ?? row.service_id,
                durationMs: (row.resolved_at ?? this.now()) - row.opened_at,
                alerts: alerts.filter((a) => a.incident_id === row.id),
            })),
            nextBefore: rows.length > limit ? page[page.length - 1].id : null,
        };
    }

    async inventory() {
        const views = await this.checkViews();
        const byId = new Map(views.map((v) => [v.id, v]));
        const serviceOfCheck = new Map(this.checks.map((check) => [check.id, check.serviceId]));
        const items = API_INVENTORY.flatMap((api) => {
            const linked = api.checkIds.map((id) => byId.get(id)).filter(Boolean) as CheckView[];
            if (!linked.length) return [];
            const serviceId = serviceOfCheck.get(linked[0].id) ?? api.serviceId;
            return [
                {
                    ...api,
                    serviceId,
                    serviceName: SERVICES.find((s) => s.id === serviceId)?.name ?? serviceId,
                    status: aggregateStatus(linked.map((c) => c.status)),
                    lastCheckedAt: linked.reduce<number | null>((max, c) => (c.lastCheckedAt && (!max || c.lastCheckedAt > max) ? c.lastCheckedAt : max), null),
                    checks: linked.map((c) => ({ id: c.id, name: c.name, status: c.status })),
                },
            ];
        });
        const strategyCounts: Record<string, number> = {};
        for (const api of items) strategyCounts[api.strategy] = (strategyCounts[api.strategy] ?? 0) + 1;
        const active = new Set(this.checks.map((check) => check.id));
        return {
            total: items.length,
            strategyCounts,
            items,
            healthChecks: PROPOSED_HEALTH_CHECKS.filter((proposed) => proposed.checkIds.some((id) => active.has(id))).map((proposed) => ({
                ...proposed,
                checkIds: proposed.checkIds.filter((id) => active.has(id)),
            })),
        };
    }

    /** Projected provider request volume from the current effective schedule. Nothing here is measured spend. */
    async estimates() {
        const views = await this.checkViews();
        const rows = views.map((v) => {
            const active = v.configStatus === 'ready';
            const perHour = active ? (3600 / v.intervalSec) * v.requestsPerRun : 0;
            return {
                checkId: v.id,
                name: v.name,
                serviceId: v.serviceId,
                provider: v.provider,
                active,
                intervalSec: v.intervalSec,
                requestsPerRun: v.requestsPerRun,
                cost: v.cost,
                costNote: v.costNote,
                perHour,
                perDay: perHour * 24,
                per30Days: perHour * 24 * 30,
            };
        });
        const byProvider: Record<string, { perDay: number; per30Days: number; metered: number }> = {};
        for (const row of rows) {
            const entry = (byProvider[row.provider] ??= { perDay: 0, per30Days: 0, metered: 0 });
            entry.perDay += row.perDay;
            entry.per30Days += row.per30Days;
            if (row.cost !== 'free') entry.metered += row.per30Days;
        }
        const sum = (key: 'perHour' | 'perDay' | 'per30Days') => rows.reduce((s, r) => s + r[key], 0);
        return {
            note: 'Projections from the configured schedule (60 s = 60/hour, 1,440/day, 43,200/30 days per request). Retries add up to one extra request on transient failures. Not measured spend.',
            totals: { perHour: sum('perHour'), perDay: sum('perDay'), per30Days: sum('per30Days'), meteredPer30Days: rows.filter((r) => r.cost !== 'free').reduce((s, r) => s + r.per30Days, 0) },
            byProvider,
            checks: rows,
        };
    }
}

export function mapResult(row: {
    id: number;
    check_id: string;
    service_id: string;
    started_at: number;
    finished_at: number;
    latency_ms: number;
    status: string;
    http_status: number | null;
    error_category: string | null;
    message: string;
    validations_json: string | null;
    metrics_json: string | null;
    attempts: number;
    trigger: string;
    instance_id: string;
}) {
    return {
        id: row.id,
        checkId: row.check_id,
        serviceId: row.service_id,
        startedAt: row.started_at,
        finishedAt: row.finished_at,
        latencyMs: row.latency_ms,
        status: row.status,
        httpStatus: row.http_status,
        errorCategory: row.error_category,
        message: row.message,
        validations: row.validations_json ? JSON.parse(row.validations_json) : [],
        metrics: row.metrics_json ? JSON.parse(row.metrics_json) : null,
        attempts: row.attempts,
        trigger: row.trigger,
    };
}
