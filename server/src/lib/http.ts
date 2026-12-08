import type { ErrorCategory } from '../checks/types.js';

export class CheckError extends Error {
    constructor(
        public readonly category: ErrorCategory,
        message: string,
        public readonly httpStatus?: number,
    ) {
        super(message);
        this.name = 'CheckError';
    }
}

export interface HttpResponse {
    url: string;
    status: number;
    headers: Headers;
    text: string;
    truncated: boolean;
    json: <T = unknown>() => T | undefined;
}

export interface HttpRequestOptions {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Uint8Array | FormData | URLSearchParams;
    signal: AbortSignal;
    maxBytes?: number;
    maxRedirects?: number;
}

export type HttpClient = (url: string, options: HttpRequestOptions) => Promise<HttpResponse>;

/**
 * Outbound host allowlist. Monitoring never fetches arbitrary URLs: every host is either a fixed
 * provider host or the hostname of a URL an operator configured through environment variables.
 */
export class HostAllowlist {
    private readonly exact = new Set<string>();
    private readonly suffixes: string[] = [];

    constructor(hosts: Iterable<string> = [], suffixes: Iterable<string> = []) {
        for (const host of hosts) this.add(host);
        for (const suffix of suffixes) this.suffixes.push(suffix.toLowerCase());
    }

    add(hostOrUrl: string | undefined) {
        if (!hostOrUrl) return;
        try {
            const host = hostOrUrl.includes('://') ? new URL(hostOrUrl).hostname : hostOrUrl;
            this.exact.add(host.toLowerCase());
        } catch {
            // invalid values are rejected by env validation; ignore here
        }
    }

    allows(host: string) {
        const lower = host.toLowerCase();
        if (this.exact.has(lower)) return true;
        return this.suffixes.some((suffix) => lower.endsWith(suffix));
    }

    list() {
        return [...this.exact].sort();
    }
}

export function createHttpClient(allowlist: HostAllowlist, fetchImpl: typeof fetch = fetch): HttpClient {
    return async function request(url, options) {
        let current = url;
        const maxRedirects = options.maxRedirects ?? 3;
        for (let hop = 0; hop <= maxRedirects; hop += 1) {
            const parsed = parseAllowed(current, allowlist);
            let response: Response;
            try {
                response = await fetchImpl(parsed.toString(), {
                    method: options.method || 'GET',
                    headers: { 'User-Agent': 'MyBookiMonitor/1.0', ...(options.headers || {}) },
                    body: options.body as RequestInit["body"],
                    signal: options.signal,
                    redirect: 'manual',
                });
            } catch (error) {
                throw toCheckError(error, options.signal);
            }
            if (response.status >= 300 && response.status < 400 && response.headers.get('location') && hop < maxRedirects) {
                current = new URL(response.headers.get('location')!, parsed).toString();
                await response.body?.cancel().catch(() => undefined);
                continue;
            }
            const { text, truncated } = await readLimited(response, options.maxBytes ?? 256 * 1024, options.signal);
            let parsedJson: unknown;
            let jsonParsed = false;
            return {
                url: parsed.toString(),
                status: response.status,
                headers: response.headers,
                text,
                truncated,
                json<T>() {
                    if (!jsonParsed) {
                        jsonParsed = true;
                        try {
                            parsedJson = JSON.parse(text);
                        } catch {
                            parsedJson = undefined;
                        }
                    }
                    return parsedJson as T | undefined;
                },
            };
        }
        throw new CheckError('invalid_response', 'Too many redirects');
    };
}

function parseAllowed(url: string, allowlist: HostAllowlist) {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        throw new CheckError('config', 'Invalid URL');
    }
    const local = ['localhost', '127.0.0.1'].includes(parsed.hostname);
    if (parsed.protocol !== 'https:' && !(local && parsed.protocol === 'http:')) {
        throw new CheckError('config', `Blocked non-HTTPS request to ${parsed.hostname}`);
    }
    if (!allowlist.allows(parsed.hostname)) {
        throw new CheckError('config', `Blocked request to ${parsed.hostname}: host is not on the monitoring allowlist`);
    }
    return parsed;
}

async function readLimited(response: Response, maxBytes: number, signal: AbortSignal) {
    if (!response.body) return { text: '', truncated: false };
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    let truncated = false;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
                const room = maxBytes - total;
                if (value.byteLength > room) {
                    chunks.push(value.slice(0, Math.max(0, room)));
                    total = maxBytes;
                    truncated = true;
                    await reader.cancel().catch(() => undefined);
                    break;
                }
                chunks.push(value);
                total += value.byteLength;
            }
        }
    } catch (error) {
        throw toCheckError(error, signal);
    }
    return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

export function toCheckError(error: unknown, signal?: AbortSignal): CheckError {
    if (error instanceof CheckError) return error;
    if (signal?.aborted) return new CheckError('timeout', 'Request timed out');
    const err = error as { name?: string; message?: string; code?: string; cause?: { code?: string; message?: string } };
    if (err?.name === 'AbortError' || err?.name === 'TimeoutError') return new CheckError('timeout', 'Request timed out');
    const code = err?.cause?.code || err?.code || '';
    if (['ENOTFOUND', 'EAI_AGAIN', 'EAI_NONAME'].includes(code)) return new CheckError('dns', `DNS lookup failed (${code})`);
    if (/CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY/i.test(code)) return new CheckError('tls', `TLS error (${code})`);
    if (['ETIMEDOUT', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT'].includes(code)) {
        return new CheckError('timeout', `Connection timed out (${code})`);
    }
    if (code) return new CheckError('network', `Network error (${code})`);
    return new CheckError('network', err?.cause?.message || err?.message || 'Network request failed');
}

export function parseRetryAfter(value: string | null, now = Date.now()): number | undefined {
    if (!value) return undefined;
    const seconds = Number(value);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds, 3600);
    const date = Date.parse(value);
    if (Number.isFinite(date)) return Math.min(Math.max(0, Math.round((date - now) / 1000)), 3600);
    return undefined;
}
