import type { MonitorEnv } from '../config/env.js';
import type { HttpClient } from '../lib/http.js';

export const STATUSES = [
    'operational',
    'degraded',
    'down',
    'auth_failed',
    'not_configured',
    'disabled',
    'unknown',
    'stale',
] as const;
export type Status = (typeof STATUSES)[number];

export type Criticality = 'P0' | 'P1' | 'P2' | 'P3';

export type ErrorCategory =
    | 'timeout'
    | 'dns'
    | 'tls'
    | 'network'
    | 'auth'
    | 'rate_limited'
    | 'server_error'
    | 'client_error'
    | 'not_found'
    | 'invalid_response'
    | 'validation_failed'
    | 'high_latency'
    | 'config'
    | 'account_status'
    | 'stale_heartbeat'
    | 'internal';

/** What a passing check actually proves. Shown next to every status so a green dot is never over-read. */
export type Coverage =
    | 'dns'
    | 'tls'
    | 'network'
    | 'http'
    | 'authentication'
    | 'account_status'
    | 'configuration'
    | 'data_retrieval'
    | 'database'
    | 'ai_inference'
    | 'realtime_session'
    | 'transcription'
    | 'worker_heartbeat'
    | 'webhook_configuration'
    | 'functional';

export type CheckKind = 'http' | 'sdk' | 'websocket' | 'smtp' | 'database' | 'dns' | 'tls' | 'worker' | 'synthetic' | 'config';

export type Strategy =
    | 'direct'
    | 'indirect'
    | 'synthetic'
    | 'passive'
    | 'manual'
    | 'not_configured'
    | 'not_implemented';

export type CostClass = 'free' | 'metered_low' | 'metered';
export type SideEffect = 'none' | 'log_entry' | 'creates_test_data';

export interface CheckOutcome {
    status: Exclude<Status, 'stale' | 'unknown' | 'disabled'>;
    message: string;
    httpStatus?: number;
    errorCategory?: ErrorCategory;
    /** Individual validation results, e.g. "status field is active". Never raw provider payloads. */
    validations?: Array<{ name: string; passed: boolean; detail?: string }>;
    retryAfterSec?: number;
    /** Small numeric facts that are safe to store (e.g. days until certificate expiry). */
    metrics?: Record<string, number | string | boolean | null>;
}

export interface CheckDeps {
    http: HttpClient;
    tlsProbe: (host: string, port: number, timeoutMs: number) => Promise<TlsProbeResult>;
}

export interface TlsProbeResult {
    authorized: boolean;
    authorizationError?: string;
    validTo?: string;
    issuer?: string;
    protocol?: string | null;
}

export interface CheckContext {
    env: MonitorEnv;
    signal: AbortSignal;
    timeoutMs: number;
    deps: CheckDeps;
    now: () => number;
}

export interface CheckDefinition {
    id: string;
    serviceId: string;
    name: string;
    description: string;
    kind: CheckKind;
    strategy: Strategy;
    method: string;
    /** Display template with identifiers masked. Never contains credentials. */
    endpoint: string;
    auth: string;
    expected: string;
    coverage: Coverage[];
    limitations: string[];
    defaultIntervalSec: number;
    minIntervalSec: number;
    defaultTimeoutMs: number;
    latencyThresholdMs: number;
    retry: { attempts: number; delayMs: number };
    cost: CostClass;
    costNote: string;
    sideEffects: SideEffect;
    sideEffectNote?: string;
    /** Provider requests per execution, for usage estimates. */
    requestsPerRun: number;
    provider: string;
    /** Checks disabled until an administrator explicitly opts in (e.g. synthetic tests that write data). */
    defaultEnabled?: boolean;
    /** Returns missing configuration names, or a reason string. Empty array means ready. */
    missingConfig: (env: MonitorEnv) => string[];
    /** Optional: if set, check is reported as disabled with this reason instead of executing. */
    disabledReason?: (env: MonitorEnv) => string | undefined;
    run: (ctx: CheckContext) => Promise<CheckOutcome>;
}
