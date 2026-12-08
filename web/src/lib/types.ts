export type Status = 'operational' | 'degraded' | 'down' | 'auth_failed' | 'not_configured' | 'disabled' | 'unknown' | 'stale';
export type RangeKey = '1h' | '24h' | '7d' | '30d';

export interface SchedulerInfo {
    healthy: boolean;
    leader: string | null;
    heartbeatAt: number | null;
    startedAt: number | null;
    ageMs: number | null;
    nextRunAt?: number | null;
    lastRunAt?: number | null;
    intervalSec?: number;
}

export interface FeatureRef {
    id: string;
    name: string;
    required: boolean;
}

export interface ServiceSummary {
    id: string;
    name: string;
    provider: string;
    category: 'internal' | 'external';
    group: string;
    criticality: string;
    description: string;
    impact: string;
    sources: string[];
    status: Status;
    message: string | null;
    checkCount: number;
    activeChecks: number;
    latencyMs: number | null;
    uptime24h: number | null;
    lastCheckedAt: number | null;
    features: FeatureRef[];
}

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
    configStatus: 'ready' | 'not_configured' | 'disabled';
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

export interface Overview {
    generatedAt: number;
    overall: Status;
    counts: Record<string, number>;
    checkCounts: { total: number; active: number; notConfigured: number; disabled: number };
    openIncidents: number;
    uptime24h: number | null;
    scheduler: SchedulerInfo;
    services: ServiceSummary[];
}

export interface ResultRow {
    id: number;
    checkId: string;
    serviceId: string;
    startedAt: number;
    finishedAt: number;
    latencyMs: number;
    status: Status;
    httpStatus: number | null;
    errorCategory: string | null;
    message: string;
    validations: Array<{ name: string; passed: boolean; detail?: string }>;
    metrics: Record<string, unknown> | null;
    attempts: number;
    trigger: string;
}

export interface Incident {
    id: number;
    check_id: string;
    service_id: string;
    status: 'open' | 'resolved';
    severity: string;
    title: string;
    opened_at: number;
    resolved_at: number | null;
    last_failure_at: number;
    failure_count: number;
    last_status: Status;
    last_message: string;
    escalated_at: number | null;
    acknowledged_at: number | null;
    acknowledged_by: string | null;
    opened_alert_suppressed: number;
    checkName: string;
    serviceName: string;
    durationMs: number;
    alerts: Array<{ id: number; channel: string; kind: string; status: string; detail: string | null; created_at: number }>;
}

export interface ApiEntry {
    id: string;
    serviceId: string;
    serviceName: string;
    origin: 'internal' | 'external';
    category: string;
    method: string;
    endpoint: string;
    purpose: string;
    criticality: string;
    strategy: string;
    reason: string;
    checkIds: string[];
    source: string;
    status: Status | null;
    lastCheckedAt: number | null;
    checks: Array<{ id: string; name: string; status: Status }>;
}

export interface Series {
    range: RangeKey;
    bucketMs: number;
    since: number;
    until: number;
    uptime: number | null;
    samples: number;
    points: Array<{ t: number; total: number; uptime: number | null; avgLatencyMs: number | null; maxLatencyMs: number; down: number; degraded: number }>;
}

export interface Settings {
    incidents: { failureThreshold: number; recoveryThreshold: number; degradedOpensIncident: boolean; escalationMinutes: number; flapCooldownMinutes: number; alertMinCriticality: string };
    alerts: { slack: boolean; teams: boolean; email: boolean; webhook: boolean; sendRecovery: boolean; sendEscalation: boolean };
    retention: { rawDays: number; rollupDays: number };
    monitoring: { paused: boolean };
}

export interface SettingsResponse {
    settings: Settings;
    channels: Array<{ id: 'slack' | 'teams' | 'email' | 'webhook'; label: string; configured: boolean; missing: string[] }>;
    configuration: Array<{ label: string; configured: boolean }>;
    database: string;
    role: string;
    allowlist: string[];
    targets: Record<string, string>;
}

export interface Estimates {
    note: string;
    totals: { perHour: number; perDay: number; per30Days: number; meteredPer30Days: number };
    byProvider: Record<string, { perDay: number; per30Days: number; metered: number }>;
    checks: Array<{ checkId: string; name: string; serviceId: string; provider: string; active: boolean; intervalSec: number; requestsPerRun: number; cost: string; costNote: string; perHour: number; perDay: number; per30Days: number }>;
}

export interface Feature {
    id: string;
    name: string;
    description: string;
    status: Status;
    evidence: string;
    requiredStatuses: Array<{ id: string; name: string; status: Status }>;
    supportStatuses: Array<{ id: string; name: string; status: Status }>;
}
