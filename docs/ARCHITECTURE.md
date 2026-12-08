# Architecture

```mermaid
flowchart LR
    subgraph Monitor["MyBooki Monitor (one Node process, or split api/worker)"]
        S[Scheduler<br/>leader lease, 1 s tick] --> R[Runner<br/>timeout, retry, latency]
        R --> A[Check adapters]
        A --> H[Allowlisted HTTP / WS / TLS / DNS / SMTP / Firestore]
        R --> P[(Results, state, rollups)]
        P --> I[Incident manager]
        I --> D[Alert dispatcher]
        API[Express API + auth] --> Q[Queries]
        Q --> P
        E[SSE event hub] --> Q
    end
    H --> MB[MyBooki hosts<br/>read-only GETs]
    H --> EXT[Providers<br/>OpenAI, Twilio, Meta, PayFast, Google, ...]
    D --> CH[Slack / Teams / Email / Webhook]
    UI[React dashboard] -->|cookie session| API
    UI -->|EventSource| E
```

## Components

| Path | Responsibility |
| --- | --- |
| `server/src/registry/` | Services, business features and the 125-entry API inventory. Pure data. |
| `server/src/checks/adapters/` | One file per provider. Each check declares its endpoint, interval, cost, side effects, required config and a `run()` that returns a classified outcome. |
| `server/src/checks/deps.ts` | The only code that touches the network: allowlisted HTTP client, WebSocket, TLS, DNS, SMTP verify and a lazy read-only Firestore reader. Tests replace it with fakes. |
| `server/src/engine/runner.ts` | Executes one check with a hard timeout, retries transient failures, applies the latency threshold, redacts messages. |
| `server/src/engine/scheduler.ts` | Decides what runs when; persists results; drives incidents, escalation and retention. |
| `server/src/engine/incidents.ts` | Opens, resolves, escalates and deduplicates incidents. |
| `server/src/alerts/` | Channel formatters and the dispatcher that records every attempt. |
| `server/src/engine/queries.ts` | Read models for the dashboard: effective status, uptime, series, logs, inventory, cost estimates. |
| `server/src/api/` | Express app (auth, CSRF, rate limits, security headers) and the SSE hub. |
| `web/` | React 19 + TanStack Query + Recharts + Tailwind dashboard. |

## Check lifecycle

1. **Resolve configuration.** `resolveCheck` combines the definition, environment and any admin override. A check is `not_configured` if a required variable is missing, `disabled` if an admin or the definition turned it off, otherwise `ready`. Intervals are never allowed below the check's minimum; timeouts are clamped to 1–60 s.
2. **Schedule.** Only ready checks get a `next_run_at`. Free checks run immediately on startup (staggered 400 ms apart); metered checks keep their persisted schedule so restarts do not cause extra paid calls. `next_run_at` is advanced *before* the run starts, so a crash mid-run cannot cause a burst.
3. **Run.** The runner aborts at the timeout (AbortController plus a race guard), retries only on timeout, network or 5xx errors, and never retries authentication failures. Metered checks have zero retries.
4. **Classify.** Adapters map provider responses to a status and an error category: 401/403/provider auth codes become `auth_failed`; 429 becomes `degraded` and sets `backoff_until` from `Retry-After`; 5xx, timeouts, DNS and TLS errors become `down`; a successful response that fails validation becomes `down/invalid_response`; a slow success becomes `degraded/high_latency`.
5. **Persist.** One row in `check_results`, an upsert into the hourly `check_rollups`, and an update of `check_state` with consecutive success/failure counts.
6. **Incidents and alerts.** See below.

## Statuses

| Status | Meaning |
| --- | --- |
| Operational | Last run passed every validation within the latency threshold. |
| Degraded | Reachable but slow, rate limited, or partially failing (e.g. a stale worker heartbeat). |
| Down | Unreachable, 5xx, timeout, or invalid response. |
| Authentication Failed | Credentials rejected, expired or revoked. |
| Not Configured | Required configuration missing. The check never runs. |
| Disabled | Turned off by an admin, or opt-in and not yet enabled. |
| Unknown | Ready but has not produced a result yet. |
| Stale | The last result is older than 2 × interval + timeout + 30 s, so the scheduler is not keeping up. Computed when read, never stored. |

A service's status is the worst status among its checks, ignoring Not Configured and Disabled. The overall headline uses P0 services; a failing lower-criticality service lowers it to at least Degraded. Uptime counts Operational and Degraded as up.

## Scheduler

- **Single leader.** Instances compete for the `scheduler_lease` row (20 s lease, renewed every 1 s tick). Only the holder runs checks, so two instances never run the same schedule. If the leader dies, another instance takes over once the lease expires and continues from the persisted `next_run_at` values.
- **Concurrency.** At most `MONITOR_MAX_CONCURRENCY` checks run at once, and a check never overlaps with itself.
- **Run now.** The API inserts a `run_requests` row, which the leader picks up on its next tick. This works when the API and scheduler run in separate processes.
- **Config reload.** Overrides and settings are re-read every 5 s. Checks that become not configured or disabled have their open incidents closed.
- **Background jobs.** Escalation runs every 30 s; retention every hour (raw results 7 days, hourly rollups 90 days by default).
- **Shutdown.** `stop()` waits for the current tick and all in-flight checks, then releases the lease.

## Database

Kysely over SQLite (development, `better-sqlite3`, WAL mode) or Postgres (production, when `DATABASE_URL` is set). The same migration creates both.

| Table | Contents |
| --- | --- |
| `services`, `checks` | Registry snapshot, synced on every start. |
| `check_overrides` | Admin changes to enabled, interval, timeout and latency threshold. |
| `check_state` | Current status, schedule, backoff and consecutive counts per check. |
| `check_results` | Raw result per run: status, latency, HTTP status, error category, redacted message and validations. No provider payloads are stored. |
| `check_rollups` | Hourly totals, up count, latency sum and max per check, used for 7 d and 30 d charts. |
| `incidents` | One open incident per check at most. |
| `alerts` | Every alert attempt with channel, outcome and redacted error. |
| `settings` | Incident, alert, retention and pause settings (JSON). |
| `run_requests` | Pending "run now" requests. |
| `scheduler_lease` | Leader lease and heartbeat. |
| `audit` | Logins, setting changes, overrides, run-now and acknowledgements. |
| `schema_migrations` | Applied migration versions. |

## Incidents and alerts

- A failure is Down or Authentication Failed (and Degraded if `degradedOpensIncident` is on).
- An incident opens after 2 consecutive failures and resolves after 1 success (both configurable).
- Deduplication: only one open incident per check; repeated failures update it instead of alerting again.
- Flapping: if the same check had an incident resolved within the cooldown (10 min), the new incident opens silently.
- Alerts go out only for services at or above the configured criticality (P2 by default).
- Escalation: one follow-up alert if an incident is still open and unacknowledged after 30 min.
- Recovery alerts are sent only if the opening alert was actually delivered.

## Real-time updates

`GET /api/events` is a Server-Sent Events stream. While at least one client is connected, the hub polls the database every 2 s and pushes `results` and `incidents` events, plus a heartbeat every 15 s. The dashboard invalidates the affected queries (debounced 1.5 s). If the stream drops, the dashboard falls back to polling every 30 s and shows "Polling" instead of "Live". The Overview countdown uses the backend's `nextRunAt`, corrected for clock skew.

## Security model

- **Credentials** live only in server environment variables. The settings endpoint reports whether each is set, never its value. Every configured secret is registered with the redactor, which also strips bearer tokens, API keys, phone numbers and email addresses from stored messages and logs.
- **SSRF protection.** Every outbound request, including each redirect hop, must target an allowlisted host over HTTPS. The allowlist is fixed provider hosts plus the phone server and BookiOps hosts. Configured URLs must be HTTPS and cannot embed credentials. There is no endpoint that accepts an arbitrary URL.
- **Read-only against MyBooki.** MyBooki checks use only GET, DNS, TLS and WebSocket upgrade; a test enforces this. Checks that create any data are opt-in and labelled.
- **Admin access.** One admin account with a scrypt password hash. Sessions are HMAC-signed, httpOnly, SameSite=Strict cookies valid for 12 h. Mutations require the `X-Requested-With: mybooki-monitor` header. Rate limits: login 5/min per IP, API 300/min, run-now 20/min per user plus a 30 s per-check cooldown. Strict CSP and security headers.
