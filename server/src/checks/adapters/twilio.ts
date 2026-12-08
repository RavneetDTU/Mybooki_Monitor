import type { MonitorEnv } from '../../config/env.js';
import { maskId } from '../../lib/redact.js';
import { check, classifyHttp, defineCheck, degraded, down, invalid, ok, requireJson } from '../helpers.js';
import type { CheckDefinition, CheckOutcome } from '../types.js';

const API = 'https://api.twilio.com/2010-04-01';
const AUTH = 'HTTP Basic: ${MONITOR_TWILIO_API_KEY_SID}:${MONITOR_TWILIO_API_KEY_SECRET} (or Account SID + Auth Token)';

function credentials(env: MonitorEnv) {
    const user = env.MONITOR_TWILIO_API_KEY_SID || env.MONITOR_TWILIO_ACCOUNT_SID;
    const pass = env.MONITOR_TWILIO_API_KEY_SID ? env.MONITOR_TWILIO_API_KEY_SECRET : env.MONITOR_TWILIO_AUTH_TOKEN;
    return { Authorization: `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}` };
}

function missingTwilio(env: MonitorEnv) {
    const gaps: string[] = [];
    if (!env.MONITOR_TWILIO_ACCOUNT_SID) gaps.push('MONITOR_TWILIO_ACCOUNT_SID');
    const hasKey = env.MONITOR_TWILIO_API_KEY_SID && env.MONITOR_TWILIO_API_KEY_SECRET;
    if (!hasKey && !env.MONITOR_TWILIO_AUTH_TOKEN) gaps.push('MONITOR_TWILIO_API_KEY_SID + MONITOR_TWILIO_API_KEY_SECRET (or MONITOR_TWILIO_AUTH_TOKEN)');
    return gaps;
}

export const twilioAccount = defineCheck({
    id: 'twilio-account-status',
    serviceId: 'twilio-account',
    provider: 'Twilio',
    name: 'Account authentication and status',
    description: 'Fetches the Twilio account resource and checks the credentials, account identity and that status is active.',
    kind: 'http',
    strategy: 'direct',
    method: 'GET',
    endpoint: `${API}/Accounts/{AccountSid}.json`,
    auth: AUTH,
    expected: 'HTTP 200, sid equals the configured Account SID, status = active, type = Full.',
    coverage: ['network', 'tls', 'http', 'authentication', 'account_status'],
    limitations: ['Does not prove calls are answered or SMS delivered. Voice webhook configuration and Twilio alerts are separate checks.'],
    defaultIntervalSec: 60,
    latencyThresholdMs: 2500,
    costNote: 'Twilio does not bill REST reads of the account resource.',
    missingConfig: missingTwilio,
    async run({ env, signal, deps }) {
        const sid = env.MONITOR_TWILIO_ACCOUNT_SID!;
        const res = await deps.http(`${API}/Accounts/${encodeURIComponent(sid)}.json`, { headers: credentials(env), signal });
        const failure = classifyHttp(res, 'Twilio');
        if (failure) return failure;
        const body = requireJson<{ sid?: string; status?: string; type?: string }>(res, 'Twilio account');
        const validations = [
            check('sid matches configuration', body.sid === sid),
            check('status is active', body.status === 'active', body.status),
            check('account type is Full', body.type === 'Full', body.type),
        ];
        if (body.sid !== sid) return invalid('Twilio returned a different account', res.status, validations);
        if (body.status !== 'active') return down('account_status', `Twilio account status is ${body.status}`, { httpStatus: res.status, validations });
        if (body.type === 'Trial') return degraded('account_status', 'Twilio account is a Trial account (calls and SMS are restricted)', { httpStatus: res.status, validations });
        return ok(`Account ${maskId(sid)} is active`, validations, { httpStatus: res.status });
    },
});

interface IncomingNumber {
    phone_number?: string;
    status?: string;
    capabilities?: { voice?: boolean; sms?: boolean };
    voice_url?: string | null;
    voice_application_sid?: string | null;
    trunk_sid?: string | null;
}

export const twilioNumbers = defineCheck({
    id: 'twilio-number-voice-config',
    serviceId: 'twilio-voice',
    provider: 'Twilio',
    name: 'Phone numbers and voice webhook',
    description:
        'Looks up each restaurant number in IncomingPhoneNumbers and checks it exists, can take voice calls, and that its Voice webhook points at {phone server}/incoming-call (required for the SIP path per twilio_openai docs).',
    kind: 'http',
    strategy: 'direct',
    method: 'GET',
    endpoint: `${API}/Accounts/{AccountSid}/IncomingPhoneNumbers.json?PhoneNumber={E164}`,
    auth: AUTH,
    expected: 'Each number found, capabilities.voice = true, voice_url = {MONITOR_PHONE_BASE_URL}/incoming-call, no Elastic SIP trunk attached.',
    coverage: ['authentication', 'configuration', 'webhook_configuration'],
    limitations: [
        'Proves the webhook is configured, not that Twilio can reach it. Webhook delivery failures show up in the Voice alerts check.',
        'No test call is placed.',
    ],
    defaultIntervalSec: 900,
    latencyThresholdMs: 4000,
    defaultTimeoutMs: 15000,
    requestsPerRun: 1,
    missingConfig: (env) => [...missingTwilio(env), ...(env.MONITOR_TWILIO_PHONE_NUMBERS.length ? [] : ['MONITOR_TWILIO_PHONE_NUMBERS'])],
    async run({ env, signal, deps }) {
        const sid = env.MONITOR_TWILIO_ACCOUNT_SID!;
        const expectedHook = `${env.MONITOR_PHONE_BASE_URL}/incoming-call`;
        const validations: NonNullable<CheckOutcome['validations']> = [];
        const problems: string[] = [];
        let missingCount = 0;
        for (const number of env.MONITOR_TWILIO_PHONE_NUMBERS) {
            const masked = maskId(number, 3);
            const url = `${API}/Accounts/${encodeURIComponent(sid)}/IncomingPhoneNumbers.json?PhoneNumber=${encodeURIComponent(number)}&PageSize=5`;
            const res = await deps.http(url, { headers: credentials(env), signal });
            const failure = classifyHttp(res, 'Twilio');
            if (failure) return failure;
            const body = requireJson<{ incoming_phone_numbers?: IncomingNumber[] }>(res, 'Twilio numbers');
            const found = body.incoming_phone_numbers?.[0];
            if (!found) {
                missingCount += 1;
                validations.push(check(`${masked} exists on account`, false));
                problems.push(`${masked} not found on the account`);
                continue;
            }
            const voice = found.capabilities?.voice === true;
            const hook = found.voice_url || '';
            const hookOk = hook.split('?')[0].replace(/\/$/, '') === expectedHook;
            validations.push(check(`${masked} exists on account`, true));
            validations.push(check(`${masked} voice capable`, voice));
            validations.push(check(`${masked} voice webhook → /incoming-call`, hookOk, hookOk ? undefined : found.voice_application_sid ? 'uses a TwiML App' : found.trunk_sid ? 'routed to an Elastic SIP trunk' : 'points elsewhere'));
            validations.push(check(`${masked} SMS capable`, found.capabilities?.sms === true));
            if (!voice) problems.push(`${masked} cannot receive voice calls`);
            if (!hookOk) problems.push(`${masked} voice webhook does not point at the phone server /incoming-call`);
        }
        if (missingCount === env.MONITOR_TWILIO_PHONE_NUMBERS.length) return down('config', problems.join('; '), { validations });
        if (problems.length) return degraded('config', problems.join('; '), { validations });
        return ok(`${env.MONITOR_TWILIO_PHONE_NUMBERS.length} number(s) route voice to the phone server`, validations);
    },
});

export const twilioChecks: CheckDefinition[] = [twilioAccount, twilioNumbers];
