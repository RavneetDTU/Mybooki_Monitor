import type { Criticality, Strategy } from '../checks/types.js';

export interface ApiEntry {
    id: string;
    serviceId: string;
    origin: 'internal' | 'external';
    category: string;
    method: string;
    endpoint: string;
    purpose: string;
    criticality: Criticality;
    strategy: Strategy;
    reason: string;
    checkIds: string[];
    source: string;
}

type Row = [string, string, string, string, string, Criticality, Strategy, string, string[], string];

function group(category: string, origin: ApiEntry['origin'], rows: Row[]): ApiEntry[] {
    return rows.map(([id, serviceId, method, endpoint, purpose, criticality, strategy, reason, checkIds, source]) => ({
        id, serviceId, origin, category, method, endpoint, purpose, criticality, strategy, reason, checkIds, source,
    }));
}

/** APIs covered by the five monitored services. Other MyBooki routes live on phone.booki.co.za and are not polled individually. */
export const API_INVENTORY: ApiEntry[] = [
    ...group('Phone server', 'internal', [
        ['U03', 'phone-server', 'GET', 'https://phone.booki.co.za/', 'Phone server liveness. Booking APIs on this host are up when this is up.', 'P0', 'direct', 'Root GET returns a fixed JSON body.', ['phone-root'], 'twilio_openai/server.js'],
    ]),
    ...group('OpenAI', 'external', [
        ['U06', 'openai', 'GET', 'https://api.openai.com/v1/models', 'API key and model access', 'P0', 'direct', 'Model list is not billed.', ['openai-models'], 'twilio_openai/.env.example'],
        ['O01', 'openai', 'POST', 'https://api.openai.com/v1/chat/completions', 'Booking extraction models', 'P0', 'synthetic', 'Five-token prompt on each configured chat model.', ['openai-chat-inference'], 'twilio_openai/src/utils/extraction.js'],
        ['O02', 'openai', 'POST', 'https://api.openai.com/v1/audio/transcriptions', 'Whisper transcription', 'P1', 'synthetic', 'One second of synthetic audio per hour.', ['openai-transcription'], 'twilio_openai/src/utils/transcription.js'],
        ['O03', 'openai', 'TLS', 'sip.api.openai.com:5061', 'SIP endpoint used by phone calls', 'P0', 'indirect', 'TLS handshake only. No call is placed.', ['openai-sip-tls', 'openai-sip-config'], 'twilio_openai/server.js'],
    ]),
    ...group('Twilio', 'external', [
        ['U07', 'twilio', 'GET', 'https://api.twilio.com/2010-04-01/Accounts/{sid}.json', 'Account status', 'P0', 'direct', 'Account read is not billed.', ['twilio-account-status'], 'twilio_openai/.env.example'],
        ['T01', 'twilio', 'GET', 'https://api.twilio.com/2010-04-01/Accounts/{sid}/IncomingPhoneNumbers.json', 'Booking numbers and voice webhook', 'P0', 'direct', 'Confirms each number points at /incoming-call.', ['twilio-number-voice-config'], 'twilio_openai/server.js'],
    ]),
    ...group('PayFast', 'external', [
        ['F01', 'payfast', 'GET', 'https://www.payfast.co.za/eng/process', 'Checkout host', 'P0', 'indirect', 'Host reachability without a transaction.', ['payfast-site'], 'twilio_openai/src/services/payfastCheckoutService.js'],
        ['F02', 'payfast', 'GET', 'https://api.payfast.co.za/ping', 'Merchant API authentication', 'P0', 'direct', 'Signed ping. No refund or payment is created.', ['payfast-api-ping'], 'twilio_openai/src/services/refundService.js'],
    ]),
    ...group('BookiOps', 'external', [
        ['B01', 'bookiops', 'GET', '{MONITOR_BOOKIOPS_BASE_URL}{MONITOR_BOOKIOPS_HEALTH_PATH}', 'Admin dashboard health', 'P1', 'direct', 'Read-only health path supplied in configuration.', ['bookiops-health'], 'mybooki copy/src/services/bookiops.js'],
    ]),
];

export const PROPOSED_HEALTH_CHECKS: Array<{ id: string; description: string; checkIds: string[]; note: string }> = [
    { id: 'H01', description: 'Phone server GET /', checkIds: ['phone-root'], note: 'Implemented, 60 s. Covers every API on phone.booki.co.za.' },
    { id: 'H04', description: 'OpenAI GET /v1/models', checkIds: ['openai-models'], note: 'Implemented, 60 s.' },
    { id: 'H05', description: 'OpenAI chat completion', checkIds: ['openai-chat-inference'], note: 'Implemented, 15 min, metered.' },
    { id: 'H06', description: 'Twilio account status', checkIds: ['twilio-account-status'], note: 'Implemented, 60 s.' },
    { id: 'H07', description: 'Twilio IncomingPhoneNumbers', checkIds: ['twilio-number-voice-config'], note: 'Implemented, 15 min.' },
    { id: 'H12', description: 'BookiOps health', checkIds: ['bookiops-health'], note: 'Not Configured until a URL and read-only path are supplied.' },
];
