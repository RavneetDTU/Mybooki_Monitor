export class ApiError extends Error {
    constructor(public readonly status: number, message: string, public readonly retryAfter?: number) {
        super(message);
    }
}

let onUnauthorized: (() => void) | null = null;
export function setUnauthorizedHandler(handler: () => void) {
    onUnauthorized = handler;
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
    const method = init.method ?? 'GET';
    const res = await fetch(path, {
        method,
        credentials: 'same-origin',
        headers: {
            Accept: 'application/json',
            ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            ...(method !== 'GET' ? { 'X-Requested-With': 'mybooki-monitor' } : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    const text = await res.text();
    let data: unknown = undefined;
    try {
        data = text ? JSON.parse(text) : undefined;
    } catch {
        data = undefined;
    }
    if (!res.ok) {
        if (res.status === 401 && !path.startsWith('/api/auth/')) onUnauthorized?.();
        const message = (data as { error?: string } | undefined)?.error || `Request failed (${res.status})`;
        throw new ApiError(res.status, message, Number(res.headers.get('retry-after')) || undefined);
    }
    return data as T;
}
