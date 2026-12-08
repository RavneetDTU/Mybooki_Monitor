# MyBooki Monitor

An independent service and API monitoring application for MyBooki. It runs health checks against every MyBooki component and third-party provider on a schedule, stores the results, opens and resolves incidents, sends alerts, and shows everything in an admin dashboard.

It is fully separate from the MyBooki applications. It never writes to MyBooki's database, never sends WhatsApp/SMS/email to customers, never creates reservations, payments or refunds, and never calls MyBooki write endpoints. All provider calls run on the backend; no credential ever reaches the browser.

## What it monitors

Five services:

- **Phone server** (`phone.booki.co.za`). One liveness check. The booking APIs run on this host, so it being up means those APIs are up.
- **PayFast**. Checkout host and merchant API, used to take guest deposits.
- **Twilio**. Account status and the voice webhook on the booking numbers.
- **OpenAI**. API access, SIP, and booking extraction (chat plus Whisper).
- **BookiOps**. Admin dashboard used to onboard restaurants.

Checks without credentials show **Not Configured** and never execute.

## Quick start (local)

Requires Node 20.11+.

```bash
npm install
cp .env.example .env             # root .env (server/.env also works and takes precedence)
npm run hash-password            # paste the output into MONITOR_ADMIN_PASSWORD_HASH
# set MONITOR_ADMIN_USERNAME and MONITOR_SESSION_SECRET in .env

npm run dev:server               # API + scheduler on http://localhost:8080 (SQLite in server/data/)
npm run dev:web                  # dashboard on http://localhost:5180 (proxies /api to :8080)
```

With no provider credentials, only public, unauthenticated checks run (dashboard, phone server root, payment portal, TLS/DNS, PayFast host, Google discovery, BigDataCloud). Add credentials one provider at a time; see [docs/CONFIGURATION.md](docs/CONFIGURATION.md).

Production-style single process:

```bash
npm run build && npm start       # serves the built dashboard from the API process
```

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev:server` / `npm run dev:web` | Development servers |
| `npm run build` | Compile the server and build the dashboard |
| `npm start` | Run the compiled server (serves `web/dist`) |
| `npm test` | Mocked test suite (no network, in-memory database) |
| `npm run typecheck` | TypeScript checks for server and web |
| `npm run hash-password` | Generate the admin password hash |
| `npm run docs` | Regenerate the registry docs from code |

## Documentation

- [Architecture](docs/ARCHITECTURE.md): components, scheduler, database, incidents, real-time updates, security.
- [Configuration](docs/CONFIGURATION.md): environment variables, provider credentials and scopes, check frequency, database setup.
- [Deployment](docs/DEPLOYMENT.md): local development, Render and Docker, monitoring the monitor.
- [Alerts](docs/ALERTS.md): Slack, Teams, email and webhook setup, and alert rules.
- [Service registry](docs/SERVICE_REGISTRY.md), [Health checks](docs/HEALTH_CHECKS.md), [API inventory](docs/API_INVENTORY.md): generated from the code registry.
- [Testing](docs/TESTING.md), [Troubleshooting](docs/TROUBLESHOOTING.md), [Known limitations](docs/LIMITATIONS.md).

## Project layout

```
server/   Express API, scheduler, check adapters, registry, database (TypeScript)
web/      React + Tailwind dashboard (Vite)
docs/     Documentation
```
