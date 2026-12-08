import { afterEach, describe, expect, it } from 'vitest';
import { buildChannels } from '../src/alerts/channels.js';
import { AlertDispatcher } from '../src/alerts/dispatcher.js';
import { defineCheck, down, ok } from '../src/checks/helpers.js';
import type { CheckDefinition, CheckOutcome } from '../src/checks/types.js';
import { openDatabase, type DbHandle } from '../src/db/index.js';
import { migrate } from '../src/db/migrate.js';
import { IncidentManager } from '../src/engine/incidents.js';
import { overallStatus, Queries } from '../src/engine/queries.js';
import { LEASE_TTL_MS, Scheduler } from '../src/engine/scheduler.js';
import { SettingsStore } from '../src/engine/settings.js';
import { syncRegistry } from '../src/engine/store.js';
import type { ServiceDefinition } from '../src/registry/services.js';
import { FakeClock, fakeDeps, testEnv } from './helpers.js';

const SERVICE: ServiceDefinition = {
    id: 'svc',
    name: 'Mock Service',
    provider: 'Mock',
    category: 'external',
    group: 'Mock',
    criticality: 'P0',
    description: 'mock',
    sources: [],
    impact: 'mock',
};

function mockCheck(id: string, outcomes: Array<CheckOutcome | Error>, extra: Partial<CheckDefinition> = {}) {
    let i = 0;
    const calls = { count: 0 };
    const definition = defineCheck({
        id,
        serviceId: 'svc',
        provider: 'Mock',
        name: `Mock ${id}`,
        description: 'mock',
        kind: 'http',
        strategy: 'direct',
        method: 'GET',
        endpoint: 'mock',
        auth: 'none',
        expected: 'ok',
        coverage: ['http'],
        defaultIntervalSec: 60,
        retry: { attempts: 0, delayMs: 0 },
        missingConfig: () => [],
        async run() {
            calls.count += 1;
            const outcome = outcomes[Math.min(i, outcomes.length - 1)];
            i += 1;
            if (outcome instanceof Error) throw outcome;
            return outcome;
        },
        ...extra,
    });
    return { definition, calls };
}

interface Harness {
    handle: DbHandle;
    clock: FakeClock;
    settings: SettingsStore;
    sent: Array<{ url: string; body: unknown }>;
    scheduler: (instanceId?: string) => Scheduler;
    incidents: IncidentManager;
    queries: Queries;
    alerts: AlertDispatcher;
}

const handles: DbHandle[] = [];
afterEach(async () => {
    while (handles.length) await handles.pop()!.close();
});

async function harness(checks: CheckDefinition[]): Promise<Harness> {
    const env = testEnv({ MONITOR_ALERT_WEBHOOK_URL: 'https://hooks.example.com/monitor' });
    const handle = openDatabase(env);
    handles.push(handle);
    await migrate(handle.db, handle.dialect);
    await syncRegistry(handle.db, [SERVICE], checks);
    const clock = new FakeClock();
    const sent: Harness['sent'] = [];
    const fakeFetch = (async (url: string, init: RequestInit) => {
        sent.push({ url, body: JSON.parse(String(init.body)) });
        return new Response('ok', { status: 200 });
    }) as unknown as typeof fetch;
    const settings = new SettingsStore(handle.db, 0);
    const alerts = new AlertDispatcher(handle.db, buildChannels(env, fakeFetch), settings, clock.now);
    const incidents = new IncidentManager(handle.db, settings, alerts, 'https://monitor.example.com', clock.now);
    const queries = new Queries(handle.db, env, checks, () => [], clock.now);
    const scheduler = (instanceId = 'a') =>
        new Scheduler({ db: handle.db, env, checks, services: [SERVICE], deps: fakeDeps(), settings, incidents, instanceId, maxConcurrency: 4, now: clock.now });
    return { handle, clock, settings, sent, scheduler, incidents, queries, alerts };
}

async function settle(h: Harness, s: Scheduler) {
    await s.tick();
    for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setTimeout(resolve, 5));
    await h.alerts.flush();
}

describe('overall status', () => {
    it('lets P0 drive the headline and caps lower-criticality failures at degraded', () => {
        expect(overallStatus([{ criticality: 'P0', status: 'operational' }, { criticality: 'P1', status: 'operational' }])).toBe('operational');
        expect(overallStatus([{ criticality: 'P0', status: 'operational' }, { criticality: 'P1', status: 'down' }])).toBe('degraded');
        expect(overallStatus([{ criticality: 'P0', status: 'down' }, { criticality: 'P3', status: 'degraded' }])).toBe('down');
        expect(overallStatus([{ criticality: 'P0', status: 'operational' }, { criticality: 'P2', status: 'not_configured' }])).toBe('operational');
    });
});

describe('scheduler, incidents and alerts (mocked checks, in-memory DB)', () => {
    it('15/16/17. opens an incident after 2 consecutive failures, alerts once, then recovers with one recovery alert', async () => {
        const { definition } = mockCheck('c1', [down('server_error', 'HTTP 503'), down('server_error', 'HTTP 503'), down('server_error', 'HTTP 503'), ok('fine')]);
        const h = await harness([definition]);
        const s = h.scheduler();

        await s.runNow('c1');
        expect((await h.queries.incidents({})).items).toHaveLength(0);

        await s.runNow('c1');
        let incidents = (await h.queries.incidents({})).items;
        expect(incidents).toHaveLength(1);
        expect(incidents[0].status).toBe('open');

        await s.runNow('c1');
        await h.alerts.flush();
        incidents = (await h.queries.incidents({})).items;
        expect(incidents).toHaveLength(1);
        expect(incidents[0].failure_count).toBe(3);
        expect(h.sent.filter((m) => (m.body as { kind: string }).kind === 'opened')).toHaveLength(1);

        await s.runNow('c1');
        await h.alerts.flush();
        incidents = (await h.queries.incidents({})).items;
        expect(incidents[0].status).toBe('resolved');
        expect(h.sent.filter((m) => (m.body as { kind: string }).kind === 'resolved')).toHaveLength(1);
    });

    it('17b. suppresses the opened alert when a check flaps inside the cooldown window', async () => {
        const failing = down('server_error', 'HTTP 500');
        const { definition } = mockCheck('flap', [failing, failing, ok('ok'), failing, failing]);
        const h = await harness([definition]);
        const s = h.scheduler();
        for (let i = 0; i < 5; i += 1) {
            await s.runNow('flap');
            h.clock.advance(60_000);
        }
        await h.alerts.flush();
        const incidents = (await h.queries.incidents({})).items;
        expect(incidents).toHaveLength(2);
        expect(incidents[0].opened_alert_suppressed).toBe(1);
        expect(h.sent.filter((m) => (m.body as { kind: string }).kind === 'opened')).toHaveLength(1);
    });

    it('escalates an unacknowledged incident once', async () => {
        const { definition } = mockCheck('esc', [down('timeout', 'slow')]);
        const h = await harness([definition]);
        const s = h.scheduler();
        await s.runNow('esc');
        await s.runNow('esc');
        h.clock.advance(31 * 60_000);
        expect(await h.incidents.escalate(() => ({ check: definition, service: SERVICE }))).toBe(1);
        expect(await h.incidents.escalate(() => ({ check: definition, service: SERVICE }))).toBe(0);
        await h.alerts.flush();
        expect(h.sent.filter((m) => (m.body as { kind: string }).kind === 'escalated')).toHaveLength(1);
    });

    it('14. lets only one instance hold the scheduler lease (duplicate check prevention)', async () => {
        const { definition, calls } = mockCheck('dup', [ok('fine')]);
        const h = await harness([definition]);
        const a = h.scheduler('a');
        const b = h.scheduler('b');
        await settle(h, a);
        await settle(h, b);
        expect(a.isLeader).toBe(true);
        expect(b.isLeader).toBe(false);
        expect(calls.count).toBe(1);
        await settle(h, a);
        expect(calls.count).toBe(1);
    });

    it('13. recovers after a scheduler restart: a new instance takes over an expired lease and keeps the schedule', async () => {
        const free = mockCheck('free', [ok('fine')]);
        const paid = mockCheck('paid', [ok('fine')], { cost: 'metered_low', defaultIntervalSec: 900, minIntervalSec: 300 });
        const h = await harness([free.definition, paid.definition]);
        const first = h.scheduler('first');
        await settle(h, first);
        h.clock.advance(1000);
        await settle(h, first);
        expect(free.calls.count).toBe(1);
        expect(paid.calls.count).toBe(1);

        // first instance crashes (no stop()); lease expires.
        h.clock.advance(LEASE_TTL_MS + 1000);
        const second = h.scheduler('second');
        await settle(h, second);
        h.clock.advance(2000);
        await settle(h, second);
        expect(second.isLeader).toBe(true);
        expect(free.calls.count).toBe(2);
        expect(paid.calls.count).toBe(1);
    });

    it('19. persists raw results and hourly rollups for history', async () => {
        const { definition } = mockCheck('hist', [ok('fine'), down('server_error', 'HTTP 500'), ok('fine')]);
        const h = await harness([definition]);
        const s = h.scheduler();
        for (let i = 0; i < 3; i += 1) {
            await s.runNow('hist');
            h.clock.advance(60_000);
        }
        const logs = await h.queries.logs({ checkId: 'hist' });
        expect(logs.items.map((r) => r.status)).toEqual(['operational', 'down', 'operational']);
        const rollup = await h.handle.db.selectFrom('check_rollups').selectAll().where('check_id', '=', 'hist').execute();
        expect(rollup.reduce((s, r) => s + r.total, 0)).toBe(3);
        expect(rollup.reduce((s, r) => s + r.up_count, 0)).toBe(2);
        const series = await h.queries.series('7d', { checkId: 'hist' });
        expect(series.samples).toBe(3);
        expect(series.uptime).toBeCloseTo(2 / 3);
    });

    it('21. marks results stale when the scheduler stops producing them', async () => {
        const { definition } = mockCheck('stale', [ok('fine')]);
        const h = await harness([definition]);
        const s = h.scheduler();
        await s.runNow('stale');
        expect((await h.queries.checkViews())[0].status).toBe('operational');
        h.clock.advance(60_000 * 2 + 10_000 + 31_000);
        const view = (await h.queries.checkViews())[0];
        expect(view.status).toBe('stale');
        const overview = await h.queries.overview();
        expect(overview.scheduler.healthy).toBe(false);
    });

    it('12. survives monitoring database failures without crashing the scheduler loop', async () => {
        const { definition } = mockCheck('dbfail', [ok('fine')]);
        const h = await harness([definition]);
        const s = h.scheduler();
        await h.handle.close();
        handles.splice(handles.indexOf(h.handle), 1);
        await expect(s.tick()).resolves.toBeUndefined();
        expect(s.isLeader).toBe(false);
    });

    it('does not execute or store results for not-configured checks', async () => {
        const { definition, calls } = mockCheck('nc', [ok('fine')], { missingConfig: () => ['MONITOR_SOMETHING'] });
        const h = await harness([definition]);
        const s = h.scheduler();
        await settle(h, s);
        expect(calls.count).toBe(0);
        const view = (await h.queries.checkViews())[0];
        expect(view.status).toBe('not_configured');
        expect((await h.queries.logs({})).items).toHaveLength(0);
    });

    it('respects Retry-After backoff from rate-limited providers', async () => {
        const { definition, calls } = mockCheck('rl', [{ status: 'degraded', errorCategory: 'rate_limited', message: '429', retryAfterSec: 600 }, ok('fine')]);
        const h = await harness([definition]);
        const s = h.scheduler();
        await settle(h, s);
        expect(calls.count).toBe(1);
        h.clock.advance(120_000);
        await settle(h, s);
        expect(calls.count).toBe(1);
        h.clock.advance(600_000);
        await settle(h, s);
        expect(calls.count).toBe(2);
    });
});
