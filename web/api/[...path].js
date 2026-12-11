/**
 * Same-origin proxy so the Vercel dashboard can reach the Express API.
 * Set MONITOR_API_URL on the Vercel project to the public API origin,
 * for example https://monitor.example.com or http://203.0.113.10:5099.
 * The browser keeps calling /api on the Vercel host, so the session cookie stays first-party.
 */

export const config = { runtime: 'edge' };

const HOP_BY_HOP = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'keep-alive']);

function json(status, body) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
    });
}

function apiBase() {
    const raw = process.env.MONITOR_API_URL?.trim();
    if (!raw) return null;
    try {
        const url = new URL(raw);
        if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
        return url;
    } catch {
        return null;
    }
}

function copyResponseHeaders(source) {
    const headers = new Headers();
    source.forEach((value, key) => {
        if (key === 'set-cookie' || key === 'content-encoding' || key === 'content-length' || key === 'transfer-encoding') return;
        headers.append(key, value);
    });
    const cookies = typeof source.getSetCookie === 'function' ? source.getSetCookie() : [];
    if (cookies.length) {
        for (const cookie of cookies) headers.append('set-cookie', cookie);
    } else {
        const cookie = source.get('set-cookie');
        if (cookie) headers.append('set-cookie', cookie);
    }
    return headers;
}

export default async function handler(request) {
    const incoming = new URL(request.url);
    if (!incoming.pathname.startsWith('/api/')) return json(404, { error: 'Not found' });

    const base = apiBase();
    if (!base) return json(503, { error: 'API proxy is not configured. Set MONITOR_API_URL on the Vercel project to the monitor API origin.' });

    const target = new URL(base.origin);
    const prefix = base.pathname.replace(/\/$/, '');
    target.pathname = `${prefix}${incoming.pathname}`;
    target.search = incoming.search;

    const headers = new Headers(request.headers);
    for (const name of HOP_BY_HOP) headers.delete(name);
    if (base.hostname.includes('ngrok')) headers.set('ngrok-skip-browser-warning', '1');

    const method = request.method.toUpperCase();
    const hasBody = method !== 'GET' && method !== 'HEAD';

    let upstream;
    try {
        upstream = await fetch(target, {
            method,
            headers,
            body: hasBody ? request.body : undefined,
            duplex: hasBody ? 'half' : undefined,
            redirect: 'manual',
            signal: incoming.pathname === '/api/events' ? undefined : AbortSignal.timeout(20_000),
        });
    } catch {
        return json(502, { error: 'Monitor API is unreachable' });
    }

    return new Response(upstream.body, {
        status: upstream.status,
        statusText: upstream.statusText,
        headers: copyResponseHeaders(upstream.headers),
    });
}
