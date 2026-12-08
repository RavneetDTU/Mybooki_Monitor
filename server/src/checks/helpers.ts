import type { MonitorEnv } from '../config/env.js';
import { CheckError, parseRetryAfter, type HttpResponse } from '../lib/http.js';
import { redact } from '../lib/redact.js';
import type { CheckDefinition, CheckOutcome, ErrorCategory } from './types.js';

type Validation = NonNullable<CheckOutcome['validations']>[number];

export function ok(message: string, validations: Validation[] = [], extra: Partial<CheckOutcome> = {}): CheckOutcome {
    return { status: 'operational', message, validations, ...extra };
}

export function degraded(category: ErrorCategory, message: string, extra: Partial<CheckOutcome> = {}): CheckOutcome {
    return { status: 'degraded', errorCategory: category, message: redact(message), ...extra };
}

export function down(category: ErrorCategory, message: string, extra: Partial<CheckOutcome> = {}): CheckOutcome {
    return { status: 'down', errorCategory: category, message: redact(message), ...extra };
}

export function authFailed(message: string, extra: Partial<CheckOutcome> = {}): CheckOutcome {
    return { status: 'auth_failed', errorCategory: 'auth', message: redact(message), ...extra };
}

/** Turns a non-2xx response into an outcome. Returns null for 2xx so callers can validate the body. */
export function classifyHttp(res: HttpResponse, label: string, allow: number[] = []): CheckOutcome | null {
    if ((res.status >= 200 && res.status < 300) || allow.includes(res.status)) return null;
    const detail = providerErrorDetail(res);
    const suffix = detail ? `: ${detail}` : '';
    if (res.status === 401 || res.status === 403) {
        return authFailed(`${label} rejected the monitoring credentials (HTTP ${res.status})${suffix}`, { httpStatus: res.status });
    }
    if (res.status === 429) {
        const retryAfterSec = parseRetryAfter(res.headers.get('retry-after'));
        return degraded('rate_limited', `${label} is rate limiting requests (HTTP 429)${retryAfterSec ? `, retry after ${retryAfterSec}s` : ''}`, {
            httpStatus: 429,
            retryAfterSec,
        });
    }
    if (res.status === 404) return down('not_found', `${label} returned HTTP 404${suffix}`, { httpStatus: 404 });
    if (res.status >= 500) return down('server_error', `${label} returned HTTP ${res.status}${suffix}`, { httpStatus: res.status });
    return down('client_error', `${label} returned HTTP ${res.status}${suffix}`, { httpStatus: res.status });
}

function providerErrorDetail(res: HttpResponse): string {
    const body = res.json<Record<string, unknown>>();
    if (!body || typeof body !== 'object') return '';
    const error = body.error as Record<string, unknown> | string | undefined;
    if (typeof error === 'string') return redact(error, 160);
    if (error && typeof error === 'object') {
        const message = [error.type, error.code, error.message].filter(Boolean).join(' ');
        return redact(message, 160);
    }
    if (typeof body.message === 'string') return redact(body.message, 160);
    return '';
}

export function invalid(message: string, httpStatus?: number, validations: Validation[] = []): CheckOutcome {
    return down('invalid_response', message, { httpStatus, validations });
}

export function check(name: string, passed: boolean, detail?: string): Validation {
    return { name, passed, detail };
}

export function requireJson<T>(res: HttpResponse, label: string): T {
    const body = res.json<T>();
    if (body === undefined) throw new CheckError('invalid_response', `${label} did not return JSON`, res.status);
    return body;
}

export function missing(env: MonitorEnv, names: Array<keyof MonitorEnv>): string[] {
    return names.filter((name) => {
        const value = env[name];
        return value === undefined || value === null || value === '' || (Array.isArray(value) && value.length === 0);
    }) as string[];
}

type Defaults = Pick<
    CheckDefinition,
    'retry' | 'latencyThresholdMs' | 'defaultTimeoutMs' | 'minIntervalSec' | 'requestsPerRun' | 'sideEffects' | 'cost' | 'costNote' | 'limitations'
>;

const DEFAULTS: Defaults = {
    retry: { attempts: 1, delayMs: 2000 },
    latencyThresholdMs: 3000,
    defaultTimeoutMs: 10000,
    minIntervalSec: 30,
    requestsPerRun: 1,
    sideEffects: 'none',
    cost: 'free',
    costNote: 'No provider charge for this request type.',
    limitations: [],
};

export function defineCheck(
    definition: Omit<CheckDefinition, keyof Defaults> & Partial<Defaults>,
): CheckDefinition {
    return { ...DEFAULTS, ...definition };
}

export function joinUrl(base: string | undefined, path: string) {
    if (!base) throw new CheckError('config', 'Base URL is not configured');
    return `${base.replace(/\/$/, '')}${path}`;
}

export function todayIn(timeZone: string, offsetDays = 0) {
    const date = new Date(Date.now() + offsetDays * 86400000);
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
    return parts;
}
