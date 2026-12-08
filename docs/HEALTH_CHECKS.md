# Health checks

> Generated from the code registry by `npm run docs`. Do not edit by hand.

## Summary

| Check | Service | Kind | Strategy | Interval (min) | Timeout | Retries | Cost | Side effects | Default | Needs |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `bookiops-health` | BookiOps | http | Direct automated check | 1 min (30 s) | 10 s | 1 | free | none | on | Not Configured — BookiOps production URL and a read-only health path are required |
| `openai-models` | OpenAI | http | Direct automated check | 1 min (30 s) | 10 s | 1 | free | none | on | MONITOR_OPENAI_API_KEY |
| `payfast-site` | PayFast | http | Indirect dependency check | 1 min (30 s) | 10 s | 1 | free | none | on | — (runs with defaults) |
| `phone-root` | Phone Server | http | Direct automated check | 1 min (30 s) | 10 s | 1 | free | none | on | — (runs with defaults) |
| `twilio-account-status` | Twilio | http | Direct automated check | 1 min (30 s) | 10 s | 1 | free | none | on | MONITOR_TWILIO_ACCOUNT_SID, MONITOR_TWILIO_API_KEY_SID + MONITOR_TWILIO_API_KEY_SECRET (or MONITOR_TWILIO_AUTH_TOKEN) |
| `openai-chat-inference` | OpenAI | synthetic | Controlled synthetic test | 15 min (5 min) | 30 s | 0 | metered_low | none | on | MONITOR_OPENAI_API_KEY |
| `openai-sip-tls` | OpenAI | tls | Indirect dependency check | 15 min (30 s) | 8 s | 1 | free | none | on | — (runs with defaults) |
| `payfast-api-ping` | PayFast | http | Direct automated check | 15 min (30 s) | 10 s | 1 | free | none | on | MONITOR_PAYFAST_MERCHANT_ID, MONITOR_PAYFAST_PASSPHRASE |
| `twilio-number-voice-config` | Twilio | http | Direct automated check | 15 min (30 s) | 15 s | 1 | free | none | on | MONITOR_TWILIO_ACCOUNT_SID, MONITOR_TWILIO_API_KEY_SID + MONITOR_TWILIO_API_KEY_SECRET (or MONITOR_TWILIO_AUTH_TOKEN), MONITOR_TWILIO_PHONE_NUMBERS |
| `openai-sip-config` | OpenAI | config | Passive monitoring | 1 h (30 s) | 1 s | 0 | free | none | on | MONITOR_OPENAI_PROJECT_ID |
| `openai-transcription` | OpenAI | synthetic | Controlled synthetic test | 1 h (15 min) | 30 s | 0 | metered_low | none | on | MONITOR_OPENAI_API_KEY |

## Details

### `phone-root` — Phone server is up

GET / on phone.booki.co.za. server.js answers {"message":"Server is running!"}. The booking APIs run in this process, so this host being up means those APIs are up.

- **Request:** `GET {MONITOR_PHONE_BASE_URL}/`
- **Auth:** None
- **Expected:** HTTP 200 JSON {"message":"Server is running!"}
- **Proves:** dns, tls, network, http
- **Latency threshold:** 2000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** One liveness check for the whole phone server. Individual routes on this host are not polled.

### `payfast-site` — Checkout host reachable

GET the PayFast process host the checkout form posts to (payfastCheckoutService.js). A GET without form fields is answered by PayFast without creating a transaction.

- **Request:** `GET https://www.payfast.co.za/eng/process (sandbox.payfast.co.za when MONITOR_PAYFAST_SANDBOX=true)`
- **Auth:** None
- **Expected:** HTTP status below 500 within the latency threshold.
- **Proves:** dns, tls, network, http
- **Latency threshold:** 3000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** Connectivity only. Cannot prove a card payment will succeed; that needs a sandbox transaction run by a person.

### `payfast-api-ping` — Merchant API authentication (ping)

Signed GET /ping on api.payfast.co.za using the same header signature scheme MyBooki uses for refunds. Proposed for monitoring; MyBooki itself does not call /ping.

- **Request:** `GET https://api.payfast.co.za/ping (?testing=true in sandbox)`
- **Auth:** Headers merchant-id, version=v1, timestamp, signature (MD5 with ${MONITOR_PAYFAST_PASSPHRASE})
- **Expected:** HTTP 200.
- **Proves:** network, tls, authentication
- **Latency threshold:** 4000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** Confirms merchant credentials and the API host. Does not prove checkout, ITN delivery or refunds work.

### `twilio-account-status` — Account authentication and status

Fetches the Twilio account resource and checks the credentials, account identity and that status is active.

- **Request:** `GET https://api.twilio.com/2010-04-01/Accounts/{AccountSid}.json`
- **Auth:** HTTP Basic: ${MONITOR_TWILIO_API_KEY_SID}:${MONITOR_TWILIO_API_KEY_SECRET} (or Account SID + Auth Token)
- **Expected:** HTTP 200, sid equals the configured Account SID, status = active, type = Full.
- **Proves:** network, tls, http, authentication, account_status
- **Latency threshold:** 2500 ms (above it the check reports degraded)
- **Cost:** Twilio does not bill REST reads of the account resource.
- **Limitation:** Does not prove calls are answered or SMS delivered. Voice webhook configuration and Twilio alerts are separate checks.

### `twilio-number-voice-config` — Phone numbers and voice webhook

Looks up each restaurant number in IncomingPhoneNumbers and checks it exists, can take voice calls, and that its Voice webhook points at {phone server}/incoming-call (required for the SIP path per twilio_openai docs).

- **Request:** `GET https://api.twilio.com/2010-04-01/Accounts/{AccountSid}/IncomingPhoneNumbers.json?PhoneNumber={E164}`
- **Auth:** HTTP Basic: ${MONITOR_TWILIO_API_KEY_SID}:${MONITOR_TWILIO_API_KEY_SECRET} (or Account SID + Auth Token)
- **Expected:** Each number found, capabilities.voice = true, voice_url = {MONITOR_PHONE_BASE_URL}/incoming-call, no Elastic SIP trunk attached.
- **Proves:** authentication, configuration, webhook_configuration
- **Latency threshold:** 4000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** Proves the webhook is configured, not that Twilio can reach it. Webhook delivery failures show up in the Voice alerts check.
- **Limitation:** No test call is placed.

### `openai-models` — API key and model access

Lists models with the monitoring key and confirms every model MyBooki calls is visible to the project.

- **Request:** `GET https://api.openai.com/v1/models`
- **Auth:** Authorization: Bearer ${MONITOR_OPENAI_API_KEY}
- **Expected:** HTTP 200 with a data[] list containing every model in MONITOR_OPENAI_REQUIRED_MODELS.
- **Proves:** network, tls, http, authentication, configuration
- **Latency threshold:** 2500 ms (above it the check reports degraded)
- **Cost:** OpenAI does not bill model-list requests (confirm on your billing page).
- **Limitation:** A listed model does not prove inference, Realtime, or Whisper work. Those have their own checks.

### `openai-sip-config` — SIP project configuration

Confirms the OpenAI project id used in sip:{OPENAI_PROJECT_ID}@sip.api.openai.com (server.js) is set and well formed. No call is placed.

- **Request:** `CONFIG sip:${MONITOR_OPENAI_PROJECT_ID}@sip.api.openai.com;transport=tls`
- **Auth:** None (configuration only)
- **Expected:** Project id matches proj_… format.
- **Proves:** configuration
- **Latency threshold:** 3000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** Only checks the monitor copy of the project id. Keep it equal to the phone server OPENAI_PROJECT_ID.
- **Limitation:** Answering a real SIP call requires a live inbound call; never automated.

### `openai-sip-tls` — SIP endpoint reachability (TLS 5061)

Opens a TLS connection to sip.api.openai.com:5061 (the transport=tls target Twilio dials) and validates the certificate.

- **Request:** `TLS sip.api.openai.com:5061`
- **Auth:** None
- **Expected:** TLS handshake succeeds with a trusted certificate.
- **Proves:** dns, network, tls
- **Latency threshold:** 3000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** Twilio reaches this host from its own network. A pass from the monitor host is a strong but indirect signal.

### `openai-chat-inference` — Chat inference (production models)

Sends a five-token synthetic prompt to each chat model MyBooki uses (gpt-4o-mini for the widget, gpt-4.1-mini for WhatsApp and marketing, gpt-4 for post-call extraction) and checks a reply is generated.

- **Request:** `POST https://api.openai.com/v1/chat/completions`
- **Auth:** Authorization: Bearer ${MONITOR_OPENAI_API_KEY}
- **Expected:** HTTP 200 with choices[0].message.content non-empty for every model in MONITOR_OPENAI_CHAT_MODELS.
- **Proves:** authentication, ai_inference
- **Latency threshold:** 12000 ms (above it the check reports degraded)
- **Cost:** Billed per token. Roughly 20 input and up to 5 output tokens per model per run.
- **Limitation:** Proves the models answer a trivial prompt. It does not exercise the MyBooki booking prompts or tools.
- **Limitation:** Does not prove Realtime voice works.

### `openai-transcription` — Whisper transcription

Uploads a generated one-second tone to /v1/audio/transcriptions with whisper-1 (the model transcription.js uses) and checks a text field comes back.

- **Request:** `POST https://api.openai.com/v1/audio/transcriptions`
- **Auth:** Authorization: Bearer ${MONITOR_OPENAI_API_KEY}
- **Expected:** HTTP 200 with a string text field (may be empty for a tone).
- **Proves:** authentication, transcription
- **Latency threshold:** 15000 ms (above it the check reports degraded)
- **Cost:** Billed per audio minute; each run sends one second of audio.
- **Limitation:** Uses a synthetic tone, so recognition accuracy is not measured. Recording download from Twilio is not tested.

### `bookiops-health` — BookiOps health endpoint

GET a read-only health path on the BookiOps admin dashboard used to onboard restaurants.

- **Request:** `GET {MONITOR_BOOKIOPS_BASE_URL}{MONITOR_BOOKIOPS_HEALTH_PATH}`
- **Auth:** Optional Authorization: Bearer ${MONITOR_BOOKIOPS_TOKEN}
- **Expected:** HTTP 2xx from the operator-supplied read-only health path.
- **Proves:** network, tls, http
- **Latency threshold:** 3000 ms (above it the check reports degraded)
- **Cost:** No provider charge for this request type.
- **Limitation:** Only GET is issued. The health path comes from configuration.

## Proposed MyBooki health endpoints (H01–H13)

These are endpoints the inventory recommends MyBooki add. Until they exist, the listed checks cover the same ground from outside.

| Id | Proposal | Covered today by | Note |
| --- | --- | --- | --- |
| H01 | Phone server GET / | phone-root | Implemented, 60 s. Covers every API on phone.booki.co.za. |
| H04 | OpenAI GET /v1/models | openai-models | Implemented, 60 s. |
| H05 | OpenAI chat completion | openai-chat-inference | Implemented, 15 min, metered. |
| H06 | Twilio account status | twilio-account-status | Implemented, 60 s. |
| H07 | Twilio IncomingPhoneNumbers | twilio-number-voice-config | Implemented, 15 min. |
| H12 | BookiOps health | bookiops-health | Not Configured until a URL and read-only path are supplied. |
