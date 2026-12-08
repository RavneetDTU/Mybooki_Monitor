import crypto from 'node:crypto';

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export function hashPassword(password: string) {
    const salt = crypto.randomBytes(16);
    const hash = crypto.scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
    return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password: string, stored: string | undefined) {
    if (!stored) return false;
    const parts = stored.split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, saltText, hashText] = parts;
    const expected = Buffer.from(hashText, 'base64url');
    const actual = crypto.scryptSync(password, Buffer.from(saltText, 'base64url'), expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export interface Session {
    u: string;
    iat: number;
    exp: number;
}

export const SESSION_COOKIE = 'mm_session';
export const SESSION_TTL_MS = 12 * 3600_000;

function sign(payload: string, secret: string) {
    return crypto.createHmac('sha256', secret).update(payload).digest('base64url');
}

export function createSessionToken(username: string, secret: string, now = Date.now()) {
    const payload = Buffer.from(JSON.stringify({ u: username, iat: now, exp: now + SESSION_TTL_MS } satisfies Session)).toString('base64url');
    return `${payload}.${sign(payload, secret)}`;
}

export function readSessionToken(token: string | undefined, secret: string, now = Date.now()): Session | null {
    if (!token) return null;
    const [payload, signature] = token.split('.');
    if (!payload || !signature) return null;
    const expected = sign(payload, secret);
    if (expected.length !== signature.length || !crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) return null;
    try {
        const session = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Session;
        if (typeof session.u !== 'string' || typeof session.exp !== 'number' || session.exp < now) return null;
        return session;
    } catch {
        return null;
    }
}

export function parseCookies(header: string | undefined) {
    const out: Record<string, string> = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const index = part.indexOf('=');
        if (index < 0) continue;
        const key = part.slice(0, index).trim();
        if (!key) continue;
        try {
            out[key] = decodeURIComponent(part.slice(index + 1).trim());
        } catch {
            out[key] = part.slice(index + 1).trim();
        }
    }
    return out;
}

export function safeEqual(a: string | undefined, b: string | undefined) {
    if (!a || !b) return false;
    const left = crypto.createHash('sha256').update(a).digest();
    const right = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(left, right);
}
