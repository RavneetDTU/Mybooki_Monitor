# Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Server exits with `Invalid monitor configuration: …` | A URL is not HTTPS, embeds credentials, or a health path is malformed. | Correct the named variable. Only `localhost` may use `http`. |
| `MONITOR_SESSION_SECRET must be set … in production` | `NODE_ENV=production` without a 32+ character secret. | Set the secret. |
| Login says admin is not configured | `MONITOR_ADMIN_USERNAME` or `MONITOR_ADMIN_PASSWORD_HASH` missing. | Run `npm run hash-password` and set both. |
| Login works but you are signed out on every request | Secure cookie over plain HTTP, or a proxy without `MONITOR_TRUST_PROXY`. | Use HTTPS in production, set `MONITOR_TRUST_PROXY=true`, or set `MONITOR_COOKIE_SECURE=false` for local HTTP. |
| Signed out after every restart | No `MONITOR_SESSION_SECRET`, so a random one is generated each start. | Set a fixed secret. |
| `403` on buttons | Request missing the CSRF header (custom clients). | Send `X-Requested-With: mybooki-monitor` on non-GET requests. |
| `429` on login or Run Check Now | Rate limit or 30 s per-check cooldown. | Wait and retry. |
| Every check shows **Stale** | The scheduler is not running: `MONITOR_ROLE=api` without a worker, monitoring paused, or the instance lost its lease. | Check `/api/health/scheduler` (with the status token) and the logs for `scheduler lease`. Unpause in Settings. |
| `/api/health/scheduler` returns 503 right after start | The first heartbeat has not been written yet. | Wait a few seconds. Persistent 503 means no scheduler instance is running. |
| A check shows **Not Configured** | Variables listed under "Missing" are not set. | Set them and restart (or redeploy). |
| `Blocked request to <host>: host is not on the monitoring allowlist` | The provider redirected to a new host, or a configured URL's host changed. | Confirm the new host is legitimate, then add it to `FIXED_HOSTS` in `server/src/checks/deps.ts`, or update the configured URL. |
| **Authentication Failed** | Credential revoked, expired or lacking scope. | Rotate the monitoring credential; check its scopes in [CONFIGURATION.md](CONFIGURATION.md). |
| **Degraded** with `rate_limited` | Provider returned 429. The check backs off until `Retry-After`. | Usually clears by itself. Lengthen the interval if it repeats. |
| **Degraded** with `high_latency` | Response slower than the check's threshold. | Investigate the target, or raise the threshold in Settings if the new latency is expected. |
| Dashboard shows "Polling" instead of "Live" | The SSE stream is blocked by a proxy or dropped. | Allow `text/event-stream` on `/api/events`, disable buffering. Polling every 30 s still works. |
| Charts for 7 d / 30 d are empty | Hourly rollups need at least one completed hour. | Wait; 1 h and 24 h charts use raw results immediately. |
| `better-sqlite3` fails to install | Native build tools missing. | Install Python 3, make and a C++ compiler, or use Postgres via `DATABASE_URL`. |
| Postgres connection fails with SSL errors locally | SSL is on for non-localhost hosts. | Add `sslmode=disable` to `DATABASE_URL` for local servers without SSL. |

## Logs

The server writes JSON lines to stdout. Messages are redacted: provider keys, bearer tokens, phone numbers, email addresses and every configured secret value are replaced before logging or storing. Set `LOG_LEVEL=debug` for more detail.
