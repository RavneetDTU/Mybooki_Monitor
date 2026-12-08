# Alerts

Every channel is off until its variables are set. Configured channels can be switched on or off individually on the Settings page without removing the variables. Every attempt, successful or not, is recorded in the `alerts` table and returned by `GET /api/alerts`.

## Channels

| Channel | Variables | Format |
| --- | --- | --- |
| Slack | `MONITOR_ALERT_SLACK_WEBHOOK_URL` | Incoming webhook with Block Kit message. Create it under Slack app → Incoming Webhooks for the alert channel. |
| Microsoft Teams | `MONITOR_ALERT_TEAMS_WEBHOOK_URL` | Adaptive Card. Use a Teams Workflows "Post to a channel when a webhook request is received" URL. |
| Email | `MONITOR_ALERT_SMTP_HOST`, `MONITOR_ALERT_SMTP_PORT`, `MONITOR_ALERT_SMTP_SECURE`, `MONITOR_ALERT_SMTP_USER`, `MONITOR_ALERT_SMTP_PASS`, `MONITOR_ALERT_EMAIL_FROM`, `MONITOR_ALERT_EMAIL_TO` (comma-separated) | Plain text. Use a mailbox separate from MyBooki's booking mail account. |
| Generic webhook | `MONITOR_ALERT_WEBHOOK_URL`, optional `MONITOR_ALERT_WEBHOOK_SECRET` | JSON `POST` (below). |

Alert webhook URLs must be HTTPS and are set only through environment variables; the dashboard cannot change them.

### Generic webhook payload

```json
{
  "source": "mybooki-monitor",
  "version": 1,
  "sentAt": "2026-11-30T09:00:00.000Z",
  "kind": "opened",
  "incidentId": 12,
  "serviceId": "phone-server",
  "serviceName": "Phone Server (Jarvis)",
  "checkId": "phone-root",
  "checkName": "Phone server root",
  "criticality": "P0",
  "status": "down",
  "message": "Phone server answered HTTP 503",
  "openedAt": 1796029200000,
  "resolvedAt": null,
  "link": "https://monitor.example.com/services/phone-server",
  "summary": "[MyBooki Monitor] Incident opened · P0 · Phone Server (Jarvis) / Phone server root"
}
```

`kind` is `opened`, `resolved`, `escalated` or `test`. With a secret configured, two headers are added:

- `X-Monitor-Timestamp`: Unix seconds.
- `X-Monitor-Signature`: `sha256=` + hex HMAC-SHA256 of `"<timestamp>.<raw body>"` using the secret.

Verify by recomputing the HMAC over the raw request body, comparing in constant time, and rejecting timestamps older than 5 minutes.

## When alerts are sent

| Event | Rule (defaults, all configurable) |
| --- | --- |
| Opened | After 2 consecutive failures (Down or Authentication Failed; Degraded only if enabled). One alert per incident. |
| Flap suppression | If the same check had an incident resolved in the last 10 minutes, the new incident opens without an alert. |
| Escalated | Once, if the incident is still open and unacknowledged after 30 minutes. Acknowledge on the Incidents page to stop it. |
| Resolved | After 1 success, only if the opening alert was delivered. |
| Criticality filter | Only services at P2 or more critical alert. P3 incidents are recorded but silent. |
| Not configured or disabled | Open incidents are closed silently; no alerts. |

Use **Send test** next to a channel on the Settings page to send it a `test` message. Test alerts ignore the per-channel switch, so you can verify delivery before enabling a channel.
