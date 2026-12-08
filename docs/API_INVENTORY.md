# API inventory

> Generated from the code registry by `npm run docs`. Do not edit by hand.

10 APIs covered by the monitored services. Phone-server routes are represented by the single phone.booki.co.za check.

| Strategy | APIs |
| --- | --- |
| Direct automated check | 6 |
| Indirect dependency check | 2 |
| Controlled synthetic test | 2 |
| Passive monitoring | 0 |
| Manual test required | 0 |
| Not configured | 0 |
| Not implemented | 0 |

## Phone server (internal)

| Id | Method | Endpoint | Purpose | Crit. | Strategy | Why | Checks | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| U03 | GET | `https://phone.booki.co.za/` | Phone server liveness. Booking APIs on this host are up when this is up. | P0 | Direct automated check | Root GET returns a fixed JSON body. | phone-root | twilio_openai/server.js |

## OpenAI (external)

| Id | Method | Endpoint | Purpose | Crit. | Strategy | Why | Checks | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| U06 | GET | `https://api.openai.com/v1/models` | API key and model access | P0 | Direct automated check | Model list is not billed. | openai-models | twilio_openai/.env.example |
| O01 | POST | `https://api.openai.com/v1/chat/completions` | Booking extraction models | P0 | Controlled synthetic test | Five-token prompt on each configured chat model. | openai-chat-inference | twilio_openai/src/utils/extraction.js |
| O02 | POST | `https://api.openai.com/v1/audio/transcriptions` | Whisper transcription | P1 | Controlled synthetic test | One second of synthetic audio per hour. | openai-transcription | twilio_openai/src/utils/transcription.js |
| O03 | TLS | `sip.api.openai.com:5061` | SIP endpoint used by phone calls | P0 | Indirect dependency check | TLS handshake only. No call is placed. | openai-sip-tls, openai-sip-config | twilio_openai/server.js |

## Twilio (external)

| Id | Method | Endpoint | Purpose | Crit. | Strategy | Why | Checks | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| U07 | GET | `https://api.twilio.com/2010-04-01/Accounts/{sid}.json` | Account status | P0 | Direct automated check | Account read is not billed. | twilio-account-status | twilio_openai/.env.example |
| T01 | GET | `https://api.twilio.com/2010-04-01/Accounts/{sid}/IncomingPhoneNumbers.json` | Booking numbers and voice webhook | P0 | Direct automated check | Confirms each number points at /incoming-call. | twilio-number-voice-config | twilio_openai/server.js |

## PayFast (external)

| Id | Method | Endpoint | Purpose | Crit. | Strategy | Why | Checks | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F01 | GET | `https://www.payfast.co.za/eng/process` | Checkout host | P0 | Indirect dependency check | Host reachability without a transaction. | payfast-site | twilio_openai/src/services/payfastCheckoutService.js |
| F02 | GET | `https://api.payfast.co.za/ping` | Merchant API authentication | P0 | Direct automated check | Signed ping. No refund or payment is created. | payfast-api-ping | twilio_openai/src/services/refundService.js |

## BookiOps (external)

| Id | Method | Endpoint | Purpose | Crit. | Strategy | Why | Checks | Source |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B01 | GET | `{MONITOR_BOOKIOPS_BASE_URL}{MONITOR_BOOKIOPS_HEALTH_PATH}` | Admin dashboard health | P1 | Direct automated check | Read-only health path supplied in configuration. | bookiops-health | mybooki copy/src/services/bookiops.js |

