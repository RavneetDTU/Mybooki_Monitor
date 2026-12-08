import type { Criticality } from '../checks/types.js';

export interface ServiceDefinition {
    id: string;
    name: string;
    provider: string;
    category: 'external' | 'internal';
    group: string;
    criticality: Criticality;
    description: string;
    /** Where MyBooki uses this dependency (reference project paths, verified). */
    sources: string[];
    impact: string;
}

export const SERVICES: ServiceDefinition[] = [
    {
        id: 'phone-server',
        name: 'Phone Server',
        provider: 'MyBooki',
        category: 'internal',
        group: 'MyBooki',
        criticality: 'P0',
        description: 'phone.booki.co.za. Every booking API runs on this server. If it is up, those APIs are up. If it is down, they are all down.',
        sources: ['twilio_openai/server.js'],
        impact: 'AI calls, bookings, payment links and every API on this host stop.',
    },
    {
        id: 'payfast',
        name: 'PayFast',
        provider: 'PayFast',
        category: 'external',
        group: 'Payments',
        criticality: 'P0',
        description: 'Payment integration used to take deposits from guests.',
        sources: ['twilio_openai/src/services/payfastCheckoutService.js', 'twilio_openai/src/services/payfastService.js', 'twilio_openai/src/services/refundService.js'],
        impact: 'Deposits cannot be taken or confirmed.',
    },
    {
        id: 'twilio',
        name: 'Twilio',
        provider: 'Twilio',
        category: 'external',
        group: 'Phone',
        criticality: 'P0',
        description: 'Phone service that receives restaurant booking calls.',
        sources: ['twilio_openai/server.js (/incoming-call)'],
        impact: 'Restaurants miss inbound booking calls.',
    },
    {
        id: 'openai',
        name: 'OpenAI',
        provider: 'OpenAI',
        category: 'external',
        group: 'AI',
        criticality: 'P0',
        description: 'Used for SIP voice and post-call booking extraction.',
        sources: ['twilio_openai/server.js', 'twilio_openai/src/utils/extraction.js', 'twilio_openai/src/utils/transcription.js'],
        impact: 'Calls do not reach the AI, and recordings are not turned into bookings.',
    },
    {
        id: 'bookiops',
        name: 'BookiOps',
        provider: 'BookiOps',
        category: 'external',
        group: 'Operations',
        criticality: 'P1',
        description: 'Admin dashboard used to onboard restaurants.',
        sources: ['mybooki copy/src/services/bookiops.js'],
        impact: 'Restaurant onboarding from BookiOps fails. Existing restaurants keep taking bookings.',
    },
];

export function getService(id: string) {
    return SERVICES.find((service) => service.id === id);
}
