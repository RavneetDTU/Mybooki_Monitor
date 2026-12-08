# Testing

```bash
npm test          # vitest, server/test/*.test.ts
npm run typecheck
```

## Mocked versus live results

The automated suite never touches the network or a real database:

- Provider responses come from `mockHttp()` and `fakeDeps()` in `server/test/helpers.ts`.
- Every test uses an in-memory SQLite database (`SQLITE_PATH=:memory:`) that is discarded afterwards.
- Time is controlled with `FakeClock`, so incidents, staleness and escalation are tested without waiting.

Mocked results therefore never appear in any dashboard. Live results exist only in the database of a running instance, and come only from real check executions. There is no seed or demo-data command.

## Required scenarios

| # | Scenario | Test |
| --- | --- | --- |
| 1 | Successful API checks | `adapters.test.ts` → "1. reports operational for a successful API check" |
| 2 | Invalid API credentials | "2. classifies invalid credentials as auth_failed" |
| 3 | Expired access tokens | "3. … expired Meta token (code 190)", "3b. … revoked Google refresh token (invalid_grant)" |
| 4 | HTTP 401 and 403 | "2." (401) and "4. maps HTTP 403 to auth_failed" |
| 5 | HTTP 429 | "5. maps HTTP 429 to degraded with Retry-After"; `engine.test.ts` → "respects Retry-After backoff" |
| 6 | HTTP 500 and 503 | "6. maps HTTP 500 and 503 to down and retries transient failures once", "6b. does not retry authentication failures" |
| 7 | Network timeouts | "7. reports a network timeout as down/timeout" |
| 8 | Invalid response structures | "8. rejects invalid response structures" |
| 9 | High latency | "9. downgrades slow successful responses to degraded/high_latency" |
| 10 | Missing environment variables | "10. marks checks with missing environment variables as not configured"; `engine.test.ts` → "does not execute or store results for not-configured checks" |
| 11 | Individual provider failures | "11. isolates individual provider failures" |
| 12 | Monitoring database failures | `engine.test.ts` → "12. survives monitoring database failures" (logs one expected "driver has already been destroyed" error) |
| 13 | Scheduler restart recovery | "13. recovers after a scheduler restart" |
| 14 | Duplicate check prevention | "14. lets only one instance hold the scheduler lease" |
| 15–17 | Incident creation, recovery, alert deduplication | "15/16/17. opens an incident after 2 consecutive failures, alerts once, then recovers", "17b. suppresses the opened alert when a check flaps", "escalates an unacknowledged incident once" |
| 18 | Real-time dashboard updates | `api.test.ts` → "18. streams new results to dashboard clients over SSE" |
| 19 | Historical data persistence | "19. persists raw results and hourly rollups" |
| 20 | Authentication and authorization | "20." to "20d." (session required, wrong credentials, cookie flags, tampered cookie, CSRF header) |
| 21 | Stale monitoring detection | "21. marks results stale when the scheduler stops producing them" |
| 22 | Secret redaction | `security.test.ts` → redaction tests; `api.test.ts` → "never exposes credential values through the settings endpoint" |
| 23 | API request rate limiting | "23. rate limits login attempts", "23b. enforces the run-now cooldown" |

Additional safety tests: no mutating method is ever sent to a MyBooki host, every metered check runs at 5 min or slower with no retries, allowlist and redirect checks, URL validation, BookiOps Not Configured text, health endpoint detail gating, and the overall status rule.

## Manual verification

With the app running locally and no credentials, sign in and confirm:

- Overview shows the backend countdown, open incidents and "18 / 54" active checks.
- External Services lists every provider as Not Configured with the missing variable names, except the public checks.
- Run Check Now on an active check returns a new result within seconds; on a not-configured check the button is disabled.
- Settings never displays a credential value.

APIs marked **Manual test required** in the [API inventory](API_INVENTORY.md) (booking creation, SMS, payments, refunds, WhatsApp sends, campaigns) must be tested by a person against an approved test restaurant. The monitor never calls them.
