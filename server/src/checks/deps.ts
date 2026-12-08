import tls from 'node:tls';
import type { MonitorEnv } from '../config/env.js';
import { CheckError, HostAllowlist, createHttpClient, toCheckError } from '../lib/http.js';
import type { CheckDeps, TlsProbeResult } from './types.js';

export const FIXED_HOSTS = [
    'api.openai.com',
    'sip.api.openai.com',
    'api.twilio.com',
    'www.payfast.co.za',
    'sandbox.payfast.co.za',
    'api.payfast.co.za',
];

export function buildAllowlist(env: MonitorEnv) {
    const allowlist = new HostAllowlist(FIXED_HOSTS);
    for (const url of [env.MONITOR_PHONE_BASE_URL, env.MONITOR_BOOKIOPS_BASE_URL]) {
        if (!url) continue;
        allowlist.add(url);
        const host = new URL(url).hostname;
        allowlist.add(host.startsWith('www.') ? host.slice(4) : `www.${host}`);
    }
    return allowlist;
}

function tlsProbe(allowlist: HostAllowlist): CheckDeps['tlsProbe'] {
    return (host, port, timeoutMs) =>
        new Promise<TlsProbeResult>((resolve, reject) => {
            if (!allowlist.allows(host)) {
                reject(new CheckError('config', `Blocked TLS probe to ${host}`));
                return;
            }
            const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false, timeout: timeoutMs });
            const timer = setTimeout(() => {
                socket.destroy();
                reject(new CheckError('timeout', `TLS connection to ${host}:${port} timed out`));
            }, timeoutMs);
            socket.once('secureConnect', () => {
                clearTimeout(timer);
                const cert = socket.getPeerCertificate();
                const result: TlsProbeResult = {
                    authorized: socket.authorized,
                    authorizationError: socket.authorizationError ? String(socket.authorizationError) : undefined,
                    validTo: cert?.valid_to,
                    issuer: typeof cert?.issuer?.O === 'string' ? cert.issuer.O : undefined,
                    protocol: socket.getProtocol(),
                };
                socket.end();
                resolve(result);
            });
            socket.once('error', (error) => {
                clearTimeout(timer);
                reject(toCheckError(error));
            });
        });
}

export function createDeps(env: MonitorEnv, overrides: Partial<CheckDeps> = {}): CheckDeps {
    const allowlist = buildAllowlist(env);
    return {
        http: createHttpClient(allowlist),
        tlsProbe: tlsProbe(allowlist),
        ...overrides,
    };
}
