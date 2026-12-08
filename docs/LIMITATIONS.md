# Known limitations

## What the monitor cannot prove automatically

- **End-to-end business flows are not exercised.** Creating reservations, sending SMS/WhatsApp/email, PayFast payments, refunds, marketing campaigns, onboarding and restaurant config changes all have customer or financial side effects. They are listed as *Manual test required* or *Passive monitoring* in the [API inventory](API_INVENTORY.md) and must be tested by a person against an approved test restaurant.
- **Phone calls are covered indirectly.** No call is placed. Coverage comes from Twilio account status, each number's voice webhook configuration, Twilio voice error alerts, the phone server and its Media Streams WebSocket, TLS to `sip.api.openai.com:5061`, the OpenAI SIP project configuration and Realtime handshakes. A misconfigured SIP trunk route inside Twilio would only show up through Twilio alerts.
- **Webhooks from providers are not replayed.** The WhatsApp webhook route, PayFast ITN and Twilio callbacks are checked for reachability and configuration only.
- **Firestore coverage is one document.** The read proves credentials, project and connectivity, not the health of every collection.
- **Per-restaurant checks need a test restaurant.** Without `MONITOR_TEST_RESTAURANT_ID`, reservation, availability, widget, payment-history and inbox reads stay Not Configured.

## Missing information

- **BookiOps:** shows Not Configured until `MONITOR_BOOKIOPS_BASE_URL` and `MONITOR_BOOKIOPS_HEALTH_PATH` are set.
- **BookiOps:** the production base URL and a health endpoint are unknown. The health check stays Not Configured; the indirect directory check works once `MONITOR_INTERNAL_API_KEY` is approved.
- **Proposed MyBooki health endpoints (H01–H13)** do not exist yet. The monitor approximates them from outside (see [HEALTH_CHECKS.md](HEALTH_CHECKS.md)).

## Side effects of the default checks

These are read-only but leave traces on MyBooki servers:

- `phone-media-stream-ws` opens and closes a WebSocket every 5 minutes, which the phone server logs as a client connection.
- `refund-query-route` and `payment-lookup-route` request unknown IDs and receive 404s, which may appear in phone server logs.
- `whatsapp-webhook-route` sends a verification GET without a valid token, which the phone server logs as a failed verification.

Disable any of them in Settings if the log noise is unwanted.

## Credential constraints

- PayFast has no read-only credential; the signed ping needs merchant credentials. Use sandbox first.
- The phone server's internal API key is shared and not read-only.
- OpenAI probes use a small amount of paid usage (roughly 96 chat completions, 96 Realtime handshakes and 24 one-second transcriptions per day at defaults). Use a separate project with a budget cap.

## Security findings in MyBooki (not changed; reported only)

- `GET /api/restaurant/:id/details` on the phone server is unauthenticated and returns restaurant configuration. The monitor uses it only as an indirect check with the test restaurant and discards the body. Consider adding authentication on the MyBooki side.
- During local verification on 2026-11-30, `https://booki.co.za/widget.js` redirected to `www.booki.co.za/widget.js`, which returned the dashboard's HTML instead of the embed script. The reference project contains `public/widget.js`, so the production deployment appears not to serve it. The `dashboard-widget-script` check reports this as Down.

## Monitor limitations

- One admin account; no roles, MFA or SSO.
- If the whole monitor is down, it cannot alert about itself. Use an external uptime monitor on `/api/health/scheduler` ([DEPLOYMENT.md](DEPLOYMENT.md)).
- SSE updates poll the database every 2 s per API process while clients are connected.
- 7 d and 30 d charts use hourly rollups, so short outages appear averaged.
- Alert webhook URLs are trusted admin configuration and are not restricted by the check allowlist.
- The dashboard bundle is a single ~800 kB file (about 240 kB gzipped); it is not code-split.
- The Dockerfile has not been built in this environment (Docker was not available). The Render Blueprint has not been applied.
