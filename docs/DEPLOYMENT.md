# Deployment

Nothing in this repository deploys automatically. Review and approve before connecting it to any host.

## Local development

```bash
npm install
cp server/.env.example server/.env     # then set admin username, password hash, session secret
npm run dev:server                     # http://localhost:5099, SQLite at server/data/monitor.db
npm run dev:web                        # http://localhost:5180 with hot reload, proxies /api
```

Point the web dev server at another API with `MONITOR_API_URL=http://host:port npm run dev:web`.

To run the production build locally: `npm run build && npm start`, then open `http://localhost:5099`.

Local runs execute real checks against the real MyBooki hosts and providers for whatever is configured. They are read-only, but keep production credentials out of local `.env` files unless you intend to test them.

## Render (Blueprint)

[`render.yaml`](../render.yaml) defines:

- `mybooki-monitor-db`: Postgres (`basic-256mb`, Frankfurt).
- `mybooki-monitor`: a Node web service (`starter`, Frankfurt). Build `npm ci --include=dev && npm run build`, start `npm start`, health check `/api/health/ready`, auto-deploy off. It binds `0.0.0.0:$PORT`.
- Generated `MONITOR_SESSION_SECRET` and `MONITOR_STATUS_TOKEN`; prompts for the admin username, password hash and public URL.

Steps:

1. Push the repository to a Git provider (after approval).
2. In Render, choose **New → Blueprint** and select the repository. Review the plan and costs.
3. Fill the prompted variables. Generate the hash locally with `npm run hash-password`.
4. Add provider variables in the service's Environment tab, one provider at a time, after each credential is approved.
5. Set alert channel variables, then use **Send test** next to each channel on the dashboard's Settings page.

Do not use a free instance: it spins down after 15 minutes without traffic, which stops the scheduler. Do not rely on SQLite on Render; the filesystem is wiped on every deploy.

## Docker

```bash
docker build -t mybooki-monitor .
docker run --env-file server/.env -p 5099:5099 mybooki-monitor
```

The image runs as the `node` user, binds `0.0.0.0:$PORT` (default 5099) and serves the dashboard. Set `DATABASE_URL` for persistent storage, or mount a volume at `/app/server/data` if you use SQLite.

## Scaling and roles

A single `MONITOR_ROLE=all` instance is enough. To separate concerns, run one or more `api` instances (dashboard and API, no scheduler) and one or more `worker` instances (scheduler only) against the same Postgres. Extra workers are safe: the lease ensures only one runs checks at a time, and another takes over within about 20 s if it dies.

## Monitoring the monitor

Point an independent uptime service (UptimeRobot, Better Stack, Pingdom, Render health checks) at:

| Endpoint | Healthy | Use |
| --- | --- | --- |
| `GET /api/health/live` | `200 {"status":"ok"}` | Process is up. |
| `GET /api/health/ready` | `200`; `503` if the database is unreachable | Database connectivity. Render health check. |
| `GET /api/health/scheduler` | `200 {"status":"ok"}`; `503 {"status":"stale"}` if no scheduler heartbeat in 15 s | **Recommended primary monitor.** Proves checks are actually running. |

With `Authorization: Bearer <MONITOR_STATUS_TOKEN>`, `/api/health/scheduler` also returns the leader instance, heartbeat and start time, last successful cycle, pending, failing, stale and running checks. Without the token it returns only the status, so it is safe to expose.

Recommended setup: an external monitor every 1–5 minutes on `/api/health/scheduler`, alerting through a channel that does not depend on this app (for example the uptime service's own email or SMS).
