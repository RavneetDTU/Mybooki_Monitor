import { loadEnv, type MonitorEnv } from '../src/config/env.js';
import { CheckError, type HttpClient, type HttpResponse } from '../src/lib/http.js';
import type { CheckDeps } from '../src/checks/types.js';

/**
 * All tests run against mocked providers and an in-memory database. Nothing here touches a real service
 * or the monitor's own data file, so no test result can leak into a dashboard.
 */
export function testEnv(values: Record<string, string> = {}): MonitorEnv {
    return loadEnv({ NODE_ENV: 'test', SQLITE_PATH: ':memory:', MONITOR_INSTANCE_ID: 'test-instance', ...values });
}

export function response(status: number, body: unknown = '', headers: Record<string, string> = {}): HttpResponse {
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return {
        url: 'https://mock.invalid/',
        status,
        headers: new Headers(headers),
        text,
        truncated: false,
        json<T>() {
            try {
                return JSON.parse(text) as T;
            } catch {
                return undefined;
            }
        },
    };
}

type Route = HttpResponse | Error | 'hang' | ((url: string, init: Parameters<HttpClient>[1]) => HttpResponse | Promise<HttpResponse>);

/** Routes by URL substring. The first matching route wins. Unmatched URLs throw so tests never fall through to the network. */
export function mockHttp(routes: Array<[string, Route]>) {
    const calls: Array<{ url: string; method: string; headers: Record<string, string> }> = [];
    const http: HttpClient = async (url, init) => {
        calls.push({ url, method: init.method || 'GET', headers: init.headers || {} });
        const match = routes.find(([pattern]) => url.includes(pattern));
        if (!match) throw new Error(`Unmocked request to ${url}`);
        const route = match[1];
        if (route === 'hang') {
            return new Promise<HttpResponse>((_, reject) => {
                init.signal.addEventListener('abort', () => reject(new CheckError('timeout', 'Request timed out')), { once: true });
            });
        }
        if (route instanceof Error) throw route;
        if (typeof route === 'function') return route(url, init);
        return route;
    };
    return { http, calls };
}

export function fakeDeps(overrides: Partial<CheckDeps> = {}): CheckDeps {
    const unexpected = (name: string) => () => {
        throw new Error(`Unexpected ${name} call in test`);
    };
    return {
        http: unexpected('http') as unknown as HttpClient,
        tlsProbe: unexpected('tlsProbe') as unknown as CheckDeps['tlsProbe'],
        ...overrides,
    };
}

export class FakeClock {
    constructor(public t = Date.UTC(2026, 10, 30, 10, 0, 0)) {}
    now = () => this.t;
    advance(ms: number) {
        this.t += ms;
    }
}

export const OPENAI_MODELS = { data: ['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4', 'whisper-1', 'gpt-realtime'].map((id) => ({ id })) };
