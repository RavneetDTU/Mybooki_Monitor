import type { Generated } from 'kysely';

export interface ServicesTable {
    id: string;
    name: string;
    provider: string;
    category: string;
    group_name: string;
    criticality: string;
    description: string;
    impact: string;
    sources_json: string;
    updated_at: number;
}

export interface ChecksTable {
    id: string;
    service_id: string;
    name: string;
    description: string;
    kind: string;
    strategy: string;
    method: string;
    endpoint: string;
    auth: string;
    expected: string;
    coverage_json: string;
    limitations_json: string;
    default_interval_sec: number;
    min_interval_sec: number;
    default_timeout_ms: number;
    latency_threshold_ms: number;
    cost: string;
    cost_note: string | null;
    side_effects: string;
    side_effect_note: string | null;
    requests_per_run: number;
    provider: string;
    default_enabled: number;
    updated_at: number;
}

export interface CheckOverridesTable {
    check_id: string;
    enabled: number | null;
    interval_sec: number | null;
    timeout_ms: number | null;
    latency_threshold_ms: number | null;
    updated_at: number;
    updated_by: string | null;
}

export interface CheckStateTable {
    check_id: string;
    status: string;
    message: string | null;
    config_status: string;
    config_detail: string | null;
    last_result_id: number | null;
    last_started_at: number | null;
    last_finished_at: number | null;
    last_success_at: number | null;
    last_failure_at: number | null;
    consecutive_failures: number;
    consecutive_successes: number;
    next_run_at: number | null;
    backoff_until: number | null;
    latency_ms: number | null;
    http_status: number | null;
    error_category: string | null;
    updated_at: number;
}

export interface CheckResultsTable {
    id: Generated<number>;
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
}

export interface CheckRollupsTable {
    check_id: string;
    hour_start: number;
    total: number;
    up_count: number;
    degraded_count: number;
    down_count: number;
    latency_sum: number;
    latency_max: number;
}

export interface IncidentsTable {
    id: Generated<number>;
    check_id: string;
    service_id: string;
    status: string;
    severity: string;
    title: string;
    opened_at: number;
    resolved_at: number | null;
    last_failure_at: number;
    failure_count: number;
    last_status: string;
    last_message: string;
    escalated_at: number | null;
    acknowledged_at: number | null;
    acknowledged_by: string | null;
    opened_alert_suppressed: number;
}

export interface AlertsTable {
    id: Generated<number>;
    incident_id: number | null;
    channel: string;
    kind: string;
    status: string;
    detail: string | null;
    created_at: number;
}

export interface SettingsTable {
    key: string;
    value_json: string;
    updated_at: number;
}

export interface RunRequestsTable {
    id: Generated<number>;
    check_id: string;
    requested_at: number;
    requested_by: string;
    picked_at: number | null;
}

export interface SchedulerLeaseTable {
    name: string;
    holder: string;
    expires_at: number;
    heartbeat_at: number;
    started_at: number;
}

export interface AuditTable {
    id: Generated<number>;
    at: number;
    actor: string;
    action: string;
    detail: string | null;
}

export interface Database {
    services: ServicesTable;
    checks: ChecksTable;
    check_overrides: CheckOverridesTable;
    check_state: CheckStateTable;
    check_results: CheckResultsTable;
    check_rollups: CheckRollupsTable;
    incidents: IncidentsTable;
    alerts: AlertsTable;
    settings: SettingsTable;
    run_requests: RunRequestsTable;
    scheduler_lease: SchedulerLeaseTable;
    audit: AuditTable;
}
