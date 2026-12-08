import crypto from 'node:crypto';
import type { MonitorEnv } from '../../config/env.js';
import { check, classifyHttp, defineCheck, missing, ok } from '../helpers.js';
import type { CheckDefinition } from '../types.js';

function processUrl(env: MonitorEnv) {
    return env.MONITOR_PAYFAST_SANDBOX ? 'https://sandbox.payfast.co.za/eng/process' : 'https://www.payfast.co.za/eng/process';
}

export const payfastSite = defineCheck({
    id: 'payfast-site',
    serviceId: 'payfast',
    provider: 'PayFast',
    name: 'Checkout host reachable',
    description:
        'GET the PayFast process host the checkout form posts to (payfastCheckoutService.js). A GET without form fields is answered by PayFast without creating a transaction.',
    kind: 'http',
    strategy: 'indirect',
    method: 'GET',
    endpoint: 'https://www.payfast.co.za/eng/process (sandbox.payfast.co.za when MONITOR_PAYFAST_SANDBOX=true)',
    auth: 'None',
    expected: 'HTTP status below 500 within the latency threshold.',
    coverage: ['dns', 'tls', 'network', 'http'],
    limitations: ['Connectivity only. Cannot prove a card payment will succeed; that needs a sandbox transaction run by a person.'],
    defaultIntervalSec: 60,
    latencyThresholdMs: 3000,
    missingConfig: () => [],
    async run({ env, signal, deps }) {
        const res = await deps.http(processUrl(env), { signal, maxBytes: 16 * 1024, maxRedirects: 0 });
        if (res.status >= 500) return classifyHttp(res, 'PayFast')!;
        return ok(`PayFast checkout host answered HTTP ${res.status}`, [check('HTTP status below 500', true, String(res.status))], { httpStatus: res.status });
    },
});

function timestamp(date = new Date()) {
    const pad = (n: number) => String(n).padStart(2, '0');
    const offset = -date.getTimezoneOffset();
    const sign = offset >= 0 ? '+' : '-';
    const abs = Math.abs(offset);
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`;
}

/** Same signing rule as twilio_openai refundService.js: sorted header fields + passphrase, URL-encoded, MD5. */
export function payfastSignature(fields: Record<string, string>, passphrase: string) {
    const all: Record<string, string> = { ...fields, passphrase };
    const encoded = Object.keys(all)
        .sort()
        .map((key) => `${key}=${encodeURIComponent(String(all[key]).trim()).replace(/%20/g, '+')}`)
        .join('&');
    return crypto.createHash('md5').update(encoded).digest('hex');
}

export const payfastApiPing = defineCheck({
    id: 'payfast-api-ping',
    serviceId: 'payfast',
    provider: 'PayFast',
    name: 'Merchant API authentication (ping)',
    description:
        'Signed GET /ping on api.payfast.co.za using the same header signature scheme MyBooki uses for refunds. Proposed for monitoring; MyBooki itself does not call /ping.',
    kind: 'http',
    strategy: 'direct',
    method: 'GET',
    endpoint: 'https://api.payfast.co.za/ping (?testing=true in sandbox)',
    auth: 'Headers merchant-id, version=v1, timestamp, signature (MD5 with ${MONITOR_PAYFAST_PASSPHRASE})',
    expected: 'HTTP 200.',
    coverage: ['network', 'tls', 'authentication'],
    limitations: ['Confirms merchant credentials and the API host. Does not prove checkout, ITN delivery or refunds work.'],
    defaultIntervalSec: 900,
    latencyThresholdMs: 4000,
    missingConfig: (env) => missing(env, ['MONITOR_PAYFAST_MERCHANT_ID', 'MONITOR_PAYFAST_PASSPHRASE']),
    async run({ env, signal, deps }) {
        const fields = { 'merchant-id': env.MONITOR_PAYFAST_MERCHANT_ID!, timestamp: timestamp(), version: 'v1' };
        const headers = { ...fields, signature: payfastSignature(fields, env.MONITOR_PAYFAST_PASSPHRASE!) };
        const url = `https://api.payfast.co.za/ping${env.MONITOR_PAYFAST_SANDBOX ? '?testing=true' : ''}`;
        const res = await deps.http(url, { headers, signal, maxBytes: 8192 });
        const failure = classifyHttp(res, 'PayFast API');
        if (failure) return failure;
        return ok('PayFast API accepted the signed merchant request', [check('HTTP 200', true)], { httpStatus: res.status });
    },
});

export const payfastChecks: CheckDefinition[] = [payfastSite, payfastApiPing];
