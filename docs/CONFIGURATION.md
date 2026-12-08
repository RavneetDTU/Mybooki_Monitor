# Configuration

All configuration comes from environment variables, read from `server/.env` in development and from the host's environment in production. [`server/.env.example`](../server/.env.example) lists every variable with a placeholder. Never commit a real `.env`, and do not copy the production MyBooki `.env` files: create monitoring-specific credentials instead.

Missing values never stop the app. A check whose variables are missing shows **Not Configured** with the missing names, and does not run. The Settings page lists which credentials are set (never their values).

## Runtime and access

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `production` requires `MONITOR_SESSION_SECRET` and enables secure cookies. |
| `PORT`, `HOST` | `5099`, `0.0.0.0` | Render sets `PORT`. |
| `MONITOR_ROLE` | `all` | `all` = API, dashboard and scheduler; `api` = no scheduler; `worker` = scheduler only. |
| `MONITOR_INSTANCE_ID` | hostname-pid | Name used for the scheduler lease. |
| `MONITOR_MAX_CONCURRENCY` | `6` | Checks running at the same time (1–32). |
| `DATABASE_URL` | — | Postgres connection string. When set, SQLite is not used. |
| `SQLITE_PATH` | `./data/monitor.db` | Development database (relative to `server/`). `:memory:` is supported. |
| `MONITOR_SESSION_SECRET` | random per start | At least 32 characters. Without it, sessions reset on restart. |
| `MONITOR_ADMIN_USERNAME`, `MONITOR_ADMIN_PASSWORD_HASH` | — | Login is refused until both are set. Create the hash with `npm run hash-password` (minimum 12-character password). |
| `MONITOR_STATUS_TOKEN` | — | Bearer token that unlocks detailed `/api/health/scheduler` output for external uptime monitors. |
| `MONITOR_PUBLIC_URL` | — | Dashboard URL used for links in alerts. |
| `MONITOR_TRUST_PROXY` | `false` | Set `true` behind Render or another proxy. |
| `MONITOR_COOKIE_SECURE` | production | Override the Secure cookie flag. |
| `MONITOR_CORS_ORIGIN` | — | Only if the dashboard is served from a different origin. |
| `MONITOR_WEB_DIST` | `../web/dist` | Built dashboard to serve. |

## Monitored services

| Variable | Default | Used by |
| --- | --- | --- |
| `MONITOR_PHONE_BASE_URL` | `https://phone.booki.co.za` | One liveness check. The booking APIs on this host are up when this is up. |
| `MONITOR_OPENAI_API_KEY`, `MONITOR_OPENAI_PROJECT_ID`, `MONITOR_OPENAI_REQUIRED_MODELS`, `MONITOR_OPENAI_CHAT_MODELS`, `MONITOR_OPENAI_TRANSCRIPTION_MODEL` | model lists have defaults | API access, SIP, chat extraction, Whisper. |
| `MONITOR_TWILIO_ACCOUNT_SID` plus `MONITOR_TWILIO_API_KEY_SID` and `MONITOR_TWILIO_API_KEY_SECRET`, or `MONITOR_TWILIO_AUTH_TOKEN`; `MONITOR_TWILIO_PHONE_NUMBERS` | — | Account status and the voice webhook on each booking number. |
| `MONITOR_PAYFAST_MERCHANT_ID`, `MONITOR_PAYFAST_PASSPHRASE`, `MONITOR_PAYFAST_SANDBOX` | sandbox `false` | Checkout host and a signed merchant ping. No payment is created. |
| `MONITOR_BOOKIOPS_BASE_URL`, `MONITOR_BOOKIOPS_HEALTH_PATH`, `MONITOR_BOOKIOPS_TOKEN` | — | BookiOps admin dashboard health. Not Configured until the URL and path are set. |

Live checks that need production credentials should only be enabled after the credentials and test targets have been explicitly approved.

## Check frequency

Every check has a default interval, a minimum interval, a timeout and a latency threshold (see [HEALTH_CHECKS.md](HEALTH_CHECKS.md)). Defaults:

- **1 min**: phone server, PayFast checkout host, Twilio account, OpenAI model list, BookiOps health.
- **15 min**: PayFast merchant ping, Twilio number webhooks, OpenAI chat and SIP TLS.
- **1 h**: OpenAI transcription and SIP project id.

Admins can change a check's interval, timeout, latency threshold or enabled flag on the Settings page (or `PATCH /api/checks/:id/override`). Intervals below the check's minimum are rejected; metered checks have minimums of 5 min or more. Enabling a check that creates test data asks for confirmation. `DELETE /api/checks/:id/override` restores the defaults. Changes apply within 5 s.

Global settings (Settings page or `PUT /api/settings`): incident thresholds, whether Degraded opens incidents, escalation delay, flap cooldown, minimum alert criticality, per-channel switches, retention, and a global pause.

## Database setup

**Development:** nothing to do. SQLite is created at `server/data/monitor.db` on first start, and migrations run automatically.

**Production:** create a Postgres database (12+) and set `DATABASE_URL`. Migrations run on startup. SSL is used automatically unless the host is `localhost` or the URL contains `sslmode=disable`. Storage is bounded by retention: with every check configured, about 30,000 results per day are written, so 7 days of raw results is roughly 210,000 rows (on the order of 100 MB including indexes), plus about 117,000 hourly rollup rows for 90 days. Shorter raw retention reduces this proportionally.

Use Postgres whenever the filesystem is ephemeral (Render, containers); a SQLite file there is lost on every deploy.
