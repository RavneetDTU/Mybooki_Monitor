import { bookiopsHealth } from './adapters/external.js';
import { phoneRoot } from './adapters/mybooki.js';
import { openaiChat, openaiModels, openaiSipConfig, openaiSipTls, openaiTranscription } from './adapters/openai.js';
import { payfastApiPing, payfastSite } from './adapters/payfast.js';
import { twilioAccount, twilioNumbers } from './adapters/twilio.js';
import type { CheckDefinition } from './types.js';

/** The only checks that run. serviceId is the dashboard service they roll up to. */
const ACTIVE_SERVICE: Record<string, string> = {
    'phone-root': 'phone-server',
    'payfast-site': 'payfast',
    'payfast-api-ping': 'payfast',
    'twilio-account-status': 'twilio',
    'twilio-number-voice-config': 'twilio',
    'openai-models': 'openai',
    'openai-sip-config': 'openai',
    'openai-sip-tls': 'openai',
    'openai-chat-inference': 'openai',
    'openai-transcription': 'openai',
    'bookiops-health': 'bookiops',
};

const DEFINED: CheckDefinition[] = [phoneRoot, payfastSite, payfastApiPing, twilioAccount, twilioNumbers, openaiModels, openaiSipConfig, openaiSipTls, openaiChat, openaiTranscription, bookiopsHealth];

export const ALL_CHECKS: CheckDefinition[] = DEFINED.map((definition) => ({
    ...definition,
    serviceId: ACTIVE_SERVICE[definition.id],
}));

const ids = new Set<string>();
for (const definition of ALL_CHECKS) {
    if (ids.has(definition.id)) throw new Error(`Duplicate check id ${definition.id}`);
    if (!(definition.id in ACTIVE_SERVICE)) throw new Error(`Check ${definition.id} has no monitored service`);
    ids.add(definition.id);
}
if (ALL_CHECKS.length !== Object.keys(ACTIVE_SERVICE).length) {
    const missing = Object.keys(ACTIVE_SERVICE).filter((id) => !ids.has(id));
    throw new Error(`Monitored check missing from adapters: ${missing.join(', ')}`);
}

export function getCheck(id: string) {
    return ALL_CHECKS.find((definition) => definition.id === id);
}
