import { buildChannels } from './alerts/channels.js';
import { AlertDispatcher } from './alerts/dispatcher.js';
import { createApp } from './api/app.js';
import { EventHub } from './api/events.js';
import { createDeps, buildAllowlist } from './checks/deps.js';
import { ALL_CHECKS } from './checks/index.js';
import type { CheckDeps } from './checks/types.js';
import type { MonitorEnv } from './config/env.js';
import { openDatabase } from './db/index.js';
import { migrate } from './db/migrate.js';
import { IncidentManager } from './engine/incidents.js';
import { Queries } from './engine/queries.js';
import { Scheduler } from './engine/scheduler.js';
import { SettingsStore } from './engine/settings.js';
import { retireUnmonitored, syncRegistry } from './engine/store.js';
import { logger } from './lib/logger.js';
import { registerSecret } from './lib/redact.js';
import { SERVICES } from './registry/services.js';

const SECRET_KEYS: Array<keyof MonitorEnv> = [
    'MONITOR_OPENAI_API_KEY',
    'MONITOR_TWILIO_AUTH_TOKEN',
    'MONITOR_TWILIO_API_KEY_SECRET',
    'MONITOR_PAYFAST_PASSPHRASE',
    'MONITOR_BOOKIOPS_TOKEN',
    'MONITOR_ALERT_SMTP_PASS',
    'MONITOR_ALERT_SLACK_WEBHOOK_URL',
    'MONITOR_ALERT_TEAMS_WEBHOOK_URL',
    'MONITOR_ALERT_WEBHOOK_URL',
    'MONITOR_ALERT_WEBHOOK_SECRET',
    'MONITOR_STATUS_TOKEN',
    'MONITOR_SESSION_SECRET',
    'DATABASE_URL',
];

export interface Runtime {
    app: ReturnType<typeof createApp> | null;
    scheduler: Scheduler | null;
    events: EventHub | null;
    close: () => Promise<void>;
}

export async function buildRuntime(env: MonitorEnv, overrides: { deps?: Partial<CheckDeps>; fetchImpl?: typeof fetch } = {}): Promise<Runtime> {
    for (const key of SECRET_KEYS) {
        const value = env[key];
        if (typeof value === 'string') registerSecret(value);
    }
    registerSecret(env.sessionSecret);

    const handle = openDatabase(env);
    await migrate(handle.db, handle.dialect);
    await syncRegistry(handle.db, SERVICES, ALL_CHECKS);
    const retired = await retireUnmonitored(handle.db, ALL_CHECKS.map((check) => check.id));
    if (retired.retiredChecks || retired.closedIncidents) logger.info('retired checks outside the monitored set', retired);

    const settings = new SettingsStore(handle.db);
    const alerts = new AlertDispatcher(handle.db, buildChannels(env, overrides.fetchImpl), settings);
    const incidents = new IncidentManager(handle.db, settings, alerts, env.MONITOR_PUBLIC_URL);
    const runsScheduler = env.MONITOR_ROLE === 'all' || env.MONITOR_ROLE === 'worker';
    const servesApi = env.MONITOR_ROLE === 'all' || env.MONITOR_ROLE === 'api';

    const scheduler = runsScheduler
        ? new Scheduler({
              db: handle.db,
              env,
              checks: ALL_CHECKS,
              services: SERVICES,
              deps: createDeps(env, overrides.deps),
              settings,
              incidents,
              instanceId: env.instanceId,
              maxConcurrency: env.MONITOR_MAX_CONCURRENCY,
          })
        : null;

    const queries = new Queries(handle.db, env, ALL_CHECKS, () => scheduler?.runningChecks ?? []);
    const events = servesApi ? new EventHub(handle.db, queries) : null;
    const app = servesApi
        ? createApp({ env, db: handle.db, dialect: handle.dialect, checks: ALL_CHECKS, queries, settings, alerts, events: events!, allowlist: buildAllowlist(env) })
        : null;

    return {
        app,
        scheduler,
        events,
        async close() {
            events?.stop();
            await scheduler?.stop();
            await alerts.flush();
            await handle.close();
        },
    };
}
