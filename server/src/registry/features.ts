export interface FeatureDefinition {
    id: string;
    name: string;
    description: string;
    /** Services the feature cannot work without. */
    requires: string[];
    /** Services whose failure degrades part of the feature. */
    supports: string[];
    evidence: string;
}

export const FEATURES: FeatureDefinition[] = [
    {
        id: 'phone-apis',
        name: 'Phone server APIs',
        description: 'Reservations, payments, widget, WhatsApp and the other booking APIs all run on phone.booki.co.za. This host being up means those APIs are up.',
        requires: ['phone-server'],
        supports: [],
        evidence: 'GET https://phone.booki.co.za/ returns {"message":"Server is running!"}',
    },
    {
        id: 'ai-phone-booking',
        name: 'AI phone booking',
        description: 'Twilio receives the restaurant call, OpenAI handles SIP and turns the recording into a booking, and the phone server stores it.',
        requires: ['phone-server', 'twilio', 'openai'],
        supports: [],
        evidence: 'twilio_openai/server.js /incoming-call → OpenAI SIP → transcription.js → extraction.js',
    },
    {
        id: 'payments',
        name: 'Guest deposits',
        description: 'PayFast takes the deposit after a booking.',
        requires: ['payfast'],
        supports: ['phone-server'],
        evidence: 'payfastCheckoutService.js, payfastService.js, refundService.js',
    },
    {
        id: 'restaurant-onboarding',
        name: 'Restaurant onboarding',
        description: 'BookiOps admin dashboard used to onboard restaurants.',
        requires: ['bookiops'],
        supports: [],
        evidence: 'mybooki copy/src/services/bookiops.js',
    },
];
