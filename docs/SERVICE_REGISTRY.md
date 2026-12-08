# Service registry

> Generated from the code registry by `npm run docs`. Do not edit by hand.

## Internal MyBooki services

### Phone Server (`phone-server`) — P0

phone.booki.co.za. Every booking API runs on this server. If it is up, those APIs are up. If it is down, they are all down.

- **Provider / group:** MyBooki / MyBooki
- **If it fails:** AI calls, bookings, payment links and every API on this host stop.
- **Used in:** `twilio_openai/server.js`
- **Checks:** `phone-root`

## External providers

### PayFast (`payfast`) — P0

Payment integration used to take deposits from guests.

- **Provider / group:** PayFast / Payments
- **If it fails:** Deposits cannot be taken or confirmed.
- **Used in:** `twilio_openai/src/services/payfastCheckoutService.js`, `twilio_openai/src/services/payfastService.js`, `twilio_openai/src/services/refundService.js`
- **Checks:** `payfast-site`, `payfast-api-ping`

### Twilio (`twilio`) — P0

Phone service that receives restaurant booking calls.

- **Provider / group:** Twilio / Phone
- **If it fails:** Restaurants miss inbound booking calls.
- **Used in:** `twilio_openai/server.js (/incoming-call)`
- **Checks:** `twilio-account-status`, `twilio-number-voice-config`

### OpenAI (`openai`) — P0

Used for SIP voice and post-call booking extraction.

- **Provider / group:** OpenAI / AI
- **If it fails:** Calls do not reach the AI, and recordings are not turned into bookings.
- **Used in:** `twilio_openai/server.js`, `twilio_openai/src/utils/extraction.js`, `twilio_openai/src/utils/transcription.js`
- **Checks:** `openai-models`, `openai-sip-config`, `openai-sip-tls`, `openai-chat-inference`, `openai-transcription`

### BookiOps (`bookiops`) — P1

Admin dashboard used to onboard restaurants.

- **Provider / group:** BookiOps / Operations
- **If it fails:** Restaurant onboarding from BookiOps fails. Existing restaurants keep taking bookings.
- **Used in:** `mybooki copy/src/services/bookiops.js`
- **Checks:** `bookiops-health`

## Business features

| Feature | Requires | Degraded by | Evidence |
| --- | --- | --- | --- |
| Phone server APIs | Phone Server |  | GET https://phone.booki.co.za/ returns {"message":"Server is running!"} |
| AI phone booking | Phone Server, Twilio, OpenAI |  | twilio_openai/server.js /incoming-call → OpenAI SIP → transcription.js → extraction.js |
| Guest deposits | PayFast | Phone Server | payfastCheckoutService.js, payfastService.js, refundService.js |
| Restaurant onboarding | BookiOps |  | mybooki copy/src/services/bookiops.js |
