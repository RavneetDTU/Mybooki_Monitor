import type { MonitorEnv } from '../config/env.js';
import type { CheckDefinition } from '../checks/types.js';
import type { Db } from '../db/index.js';
import type { CheckOverridesTable } from '../db/schema.js';

export type ConfigStatus = 'ready' | 'not_configured' | 'disabled';

export interface EffectiveCheck {
    definition: CheckDefinition;
    configStatus: ConfigStatus;
    configDetail: string | null;
    missing: string[];
    enabled: boolean;
    intervalSec: number;
    timeoutMs: number;
    latencyThresholdMs: number;
    overridden: boolean;
}

export function resolveCheck(definition: CheckDefinition, env: MonitorEnv, override?: CheckOverridesTable): EffectiveCheck {
    const missing = definition.missingConfig(env);
    const envDisabled = definition.disabledReason?.(env);
    const enabled = override?.enabled != null ? override.enabled === 1 : definition.defaultEnabled !== false;
    let configStatus: ConfigStatus = 'ready';
    let configDetail: string | null = null;
    if (missing.length) {
        configStatus = 'not_configured';
        configDetail = missing.length === 1 && missing[0].startsWith('Not Configured') ? missing[0] : `Missing: ${missing.join(', ')}`;
    } else if (envDisabled) {
        configStatus = 'disabled';
        configDetail = envDisabled;
    } else if (!enabled) {
        configStatus = 'disabled';
        configDetail = definition.defaultEnabled === false && override?.enabled == null ? 'Opt-in check; enable it in Settings after approval' : 'Disabled by an administrator';
    }
    const intervalSec = Math.max(definition.minIntervalSec, override?.interval_sec ?? definition.defaultIntervalSec);
    const timeoutMs = Math.min(60000, Math.max(1000, override?.timeout_ms ?? definition.defaultTimeoutMs));
    const latencyThresholdMs = Math.max(100, override?.latency_threshold_ms ?? definition.latencyThresholdMs);
    return {
        definition,
        configStatus,
        configDetail,
        missing,
        enabled,
        intervalSec,
        timeoutMs,
        latencyThresholdMs,
        overridden: Boolean(override && (override.enabled != null || override.interval_sec != null || override.timeout_ms != null || override.latency_threshold_ms != null)),
    };
}

export async function loadOverrides(db: Db) {
    const rows = await db.selectFrom('check_overrides').selectAll().execute();
    return new Map(rows.map((row) => [row.check_id, row]));
}

export async function resolveAll(db: Db, definitions: CheckDefinition[], env: MonitorEnv) {
    const overrides = await loadOverrides(db);
    return definitions.map((definition) => resolveCheck(definition, env, overrides.get(definition.id)));
}

/** Result is stale if no execution finished within two intervals plus the timeout and a 30 s grace. */
export function staleAfterMs(check: Pick<EffectiveCheck, 'intervalSec' | 'timeoutMs'>) {
    return check.intervalSec * 2000 + check.timeoutMs + 30_000;
}
