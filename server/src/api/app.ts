import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AlertDispatcher } from '../alerts/dispatcher.js';
import type { MonitorEnv as LoadedEnv } from '../config/env.js';
import type { CheckDefinition } from '../checks/types.js';
import { ping, type Db, type Dialect } from '../db/index.js';
import { resolveCheck } from '../engine/effective.js';
import { aggregateStatus, RANGES, type Queries, type RangeKey } from '../engine/queries.js';
import type { SettingsStore } from '../engine/settings.js';
import { createSessionToken, parseCookies, readSessionToken, safeEqual, SESSION_COOKIE, SESSION_TTL_MS, verifyPassword } from '../lib/auth.js';
import type { HostAllowlist } from '../lib/http.js';
import { logger } from '../lib/logger.js';
import { RateLimiter } from '../lib/rateLimit.js';
import { redact } from '../lib/redact.js';
import { FEATURES } from '../registry/features.js';
import { SERVICES } from '../registry/services.js';
import type { EventHub } from './events.js';

export interface AppDeps {
    env: LoadedEnv;
    db: Db;
    dialect: Dialect;
    checks: CheckDefinition[];
    queries: Queries;
    settings: SettingsStore;
    alerts: AlertDispatcher;
    events: EventHub;
    allowlist: HostAllowlist;
    now?: () => number;
}

const CSRF_HEADER = 'x-requested-with';
const CSRF_VALUE = 'mybooki-monitor';
const RUN_NOW_COOLDOWN_MS = 30_000;

type Authed = Request & { user?: string };

class HttpError extends Error {
    constructor(public readonly status: number, message: string) {
        super(message);
    }
}

export function createApp(deps: AppDeps) {
    const { env, db, queries, settings, alerts, events } = deps;
    const now = deps.now ?? Date.now;
    const app = express();
    app.disable('x-powered-by');
    if (env.MONITOR_TRUST_PROXY) app.set('trust proxy', 1);

    const loginLimiter = new RateLimiter(5, 60_000, now);
    const apiLimiter = new RateLimiter(300, 60_000, now);
    const runLimiter = new RateLimiter(20, 60_000, now);
    const secureCookie = env.MONITOR_COOKIE_SECURE ?? env.isProduction;
    const authConfigured = Boolean(env.MONITOR_ADMIN_USERNAME && env.MONITOR_ADMIN_PASSWORD_HASH);

    app.use((req, res, next) => {
        res.set({
            'X-Content-Type-Options': 'nosniff',
            'X-Frame-Options': 'DENY',
            'Referrer-Policy': 'no-referrer',
            'Cross-Origin-Opener-Policy': 'same-origin',
            'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
            'Content-Security-Policy':
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
        });
        if (secureCookie) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
        if (req.path.startsWith('/api/')) res.set('Cache-Control', 'no-store');
        next();
    });

    if (env.MONITOR_CORS_ORIGIN) {
        const origins = env.MONITOR_CORS_ORIGIN.split(',').map((o) => o.trim());
        app.use((req, res, next) => {
            const origin = req.headers.origin;
            if (origin && origins.includes(origin)) {
                res.set({ 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type, X-Requested-With', 'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE', Vary: 'Origin' });
                if (req.method === 'OPTIONS') return void res.sendStatus(204);
            }
            next();
        });
    }

    app.use(express.json({ limit: '32kb' }));

    // ------------------------------------------------------------------ Health (self-monitoring)
    app.get('/api/health/live', (_req, res) => void res.json({ status: 'ok' }));

    app.get('/api/health/ready', async (_req, res) => {
        try {
            await ping(db);
            res.json({ status: 'ok' });
        } catch {
            res.status(503).json({ status: 'unavailable' });
        }
    });

    app.get('/api/health/scheduler', async (req, res) => {
        const detailed = safeEqual(bearer(req), env.MONITOR_STATUS_TOKEN) || Boolean(sessionUser(req));
        const health = detailed ? await queries.selfHealth() : await queries.scheduler();
        const status = health.healthy ? 'ok' : 'stale';
        res.status(health.healthy ? 200 : 503).json(detailed ? { status, ...health } : { status });
    });

    // ------------------------------------------------------------------ Auth
    function sessionUser(req: Request) {
        const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
        return readSessionToken(token, env.sessionSecret, now())?.u ?? null;
    }

    function bearer(req: Request) {
        const header = req.headers.authorization;
        return header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    }

    function clientKey(req: Request) {
        return req.ip || req.socket.remoteAddress || 'unknown';
    }

    app.post('/api/auth/login', async (req, res) => {
        const limit = loginLimiter.take(clientKey(req));
        if (!limit.allowed) {
            res.set('Retry-After', String(limit.retryAfterSec));
            return void res.status(429).json({ error: 'Too many login attempts. Try again shortly.' });
        }
        if (!authConfigured) return void res.status(503).json({ error: 'Admin login is not configured. Set MONITOR_ADMIN_USERNAME and MONITOR_ADMIN_PASSWORD_HASH.' });
        const body = z.object({ username: z.string().max(200), password: z.string().max(500) }).safeParse(req.body);
        if (!body.success) return void res.status(400).json({ error: 'Username and password are required' });
        const userOk = safeEqual(body.data.username, env.MONITOR_ADMIN_USERNAME);
        const passOk = verifyPassword(body.data.password, env.MONITOR_ADMIN_PASSWORD_HASH);
        if (!userOk || !passOk) {
            logger.warn('login failed', { ip: clientKey(req) });
            return void res.status(401).json({ error: 'Invalid username or password' });
        }
        const token = createSessionToken(body.data.username, env.sessionSecret, now());
        res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'strict', secure: secureCookie, maxAge: SESSION_TTL_MS, path: '/' });
        await audit(body.data.username, 'login');
        res.json({ user: body.data.username });
    });

    app.post('/api/auth/logout', (_req, res) => {
        res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'strict', secure: secureCookie, path: '/' });
        res.json({ ok: true });
    });

    app.get('/api/auth/me', (req, res) => {
        const user = sessionUser(req);
        if (!user) return void res.status(401).json({ error: 'Not signed in', authConfigured });
        res.json({ user, authConfigured });
    });

    // Everything below requires a session.
    app.use('/api', (req: Authed, res, next) => {
        const user = sessionUser(req);
        if (!user) return void res.status(401).json({ error: 'Not signed in' });
        const limit = apiLimiter.take(`${user}:${clientKey(req)}`);
        if (!limit.allowed) {
            res.set('Retry-After', String(limit.retryAfterSec));
            return void res.status(429).json({ error: 'Too many requests' });
        }
        if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers[CSRF_HEADER] !== CSRF_VALUE) {
            return void res.status(403).json({ error: 'Missing X-Requested-With header' });
        }
        req.user = user;
        next();
    });

    async function audit(actor: string, action: string, detail?: unknown) {
        await db.insertInto('audit').values({ at: now(), actor, action, detail: detail === undefined ? null : redact(JSON.stringify(detail), 1000) }).execute();
    }

    const rangeParam = (value: unknown): RangeKey => (typeof value === 'string' && value in RANGES ? (value as RangeKey) : '24h');
    const str = (value: unknown) => (typeof value === 'string' && value.length > 0 && value.length < 200 ? value : undefined);
    const num = (value: unknown) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? Math.floor(n) : undefined;
    };
    const getCheck = (id: string) => deps.checks.find((c) => c.id === id);

    // ------------------------------------------------------------------ Read APIs
    app.get('/api/overview', async (_req, res) => void res.json(await queries.overview()));

    app.get('/api/services', async (req, res) => {
        const category = str(req.query.category);
        const list = await queries.services();
        res.json(category ? list.filter((s) => s.category === category) : list);
    });

    app.get('/api/services/:id', async (req, res) => {
        const detail = await queries.serviceDetail(req.params.id);
        if (!detail) return void res.status(404).json({ error: 'Unknown service' });
        res.json(detail);
    });

    app.get('/api/checks', async (_req, res) => void res.json(await queries.checkViews()));

    app.get('/api/checks/:id', async (req, res) => {
        const view = (await queries.checkViews()).find((v) => v.id === req.params.id);
        if (!view) return void res.status(404).json({ error: 'Unknown check' });
        const logs = await queries.logs({ checkId: view.id, limit: 50 });
        const uptime: Record<string, number | null> = {};
        for (const range of Object.keys(RANGES) as RangeKey[]) {
            const u = (await queries.uptimeByCheck(range)).get(view.id);
            uptime[range] = u && u.total ? u.up / u.total : null;
        }
        res.json({ ...view, uptime, recentResults: logs.items });
    });

    app.get('/api/series', async (req, res) => {
        res.json(await queries.series(rangeParam(req.query.range), { serviceId: str(req.query.serviceId), checkId: str(req.query.checkId) }));
    });

    app.get('/api/logs', async (req, res) => {
        res.json(
            await queries.logs({
                status: str(req.query.status),
                serviceId: str(req.query.serviceId),
                checkId: str(req.query.checkId),
                trigger: str(req.query.trigger),
                before: num(req.query.before),
                limit: num(req.query.limit),
            }),
        );
    });

    app.get('/api/incidents', async (req, res) => {
        res.json(await queries.incidents({ status: str(req.query.status), before: num(req.query.before), limit: num(req.query.limit) }));
    });

    app.get('/api/inventory', async (_req, res) => void res.json(await queries.inventory()));

    app.get('/api/features', async (_req, res) => {
        const services = await queries.services();
        const statusOf = new Map(services.map((s) => [s.id, s.status]));
        res.json(
            FEATURES.map((feature) => {
                const required = aggregateStatus(feature.requires.map((id) => statusOf.get(id) ?? 'unknown'));
                const supportBad = feature.supports.filter((id) => ['down', 'auth_failed'].includes(statusOf.get(id) ?? ''));
                const status = required === 'operational' && supportBad.length ? 'degraded' : required;
                return {
                    ...feature,
                    status,
                    requiredStatuses: feature.requires.map((id) => ({ id, name: SERVICES.find((s) => s.id === id)?.name ?? id, status: statusOf.get(id) ?? 'unknown' })),
                    supportStatuses: feature.supports.map((id) => ({ id, name: SERVICES.find((s) => s.id === id)?.name ?? id, status: statusOf.get(id) ?? 'unknown' })),
                };
            }),
        );
    });

    app.get('/api/estimates', async (_req, res) => void res.json(await queries.estimates()));

    app.get('/api/settings', async (_req, res) => {
        const groups: Array<[string, Array<keyof LoadedEnv>]> = [
            ['Database', ['DATABASE_URL']],
            ['Admin login', ['MONITOR_ADMIN_USERNAME', 'MONITOR_ADMIN_PASSWORD_HASH']],
            ['Status token', ['MONITOR_STATUS_TOKEN']],
            ['Phone server', ['MONITOR_PHONE_BASE_URL']],
            ['OpenAI', ['MONITOR_OPENAI_API_KEY']],
            ['OpenAI SIP project', ['MONITOR_OPENAI_PROJECT_ID']],
            ['Twilio', ['MONITOR_TWILIO_ACCOUNT_SID']],
            ['Twilio numbers', ['MONITOR_TWILIO_PHONE_NUMBERS']],
            ['PayFast API', ['MONITOR_PAYFAST_MERCHANT_ID']],
            ['BookiOps', ['MONITOR_BOOKIOPS_BASE_URL', 'MONITOR_BOOKIOPS_HEALTH_PATH']],
        ];
        const configured = groups.map(([label, keys]) => ({
            label,
            configured: keys.some((k) => {
                const value = env[k];
                return Array.isArray(value) ? value.length > 0 : Boolean(value);
            }),
        }));
        res.json({
            settings: await settings.get(),
            channels: alerts.describe(),
            configuration: configured,
            database: deps.dialect,
            role: env.MONITOR_ROLE,
            allowlist: deps.allowlist.list(),
            targets: {
                phone: env.MONITOR_PHONE_BASE_URL,
            },
        });
    });

    app.put('/api/settings', async (req: Authed, res) => {
        try {
            const updated = await settings.update(req.body);
            await audit(req.user!, 'settings.update', req.body);
            res.json(updated);
        } catch (error) {
            res.status(400).json({ error: 'Invalid settings', detail: error instanceof z.ZodError ? error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) : undefined });
        }
    });

    app.get('/api/alerts', async (req, res) => {
        const rows = await db.selectFrom('alerts').selectAll().orderBy('id', 'desc').limit(Math.min(200, num(req.query.limit) ?? 100)).execute();
        res.json(rows);
    });

    app.post('/api/alerts/test', async (req: Authed, res) => {
        const body = z.object({ channel: z.enum(['slack', 'teams', 'email', 'webhook']) }).safeParse(req.body);
        if (!body.success) return void res.status(400).json({ error: 'Unknown channel' });
        const results = await alerts.send(
            {
                kind: 'test',
                incidentId: null,
                serviceId: 'monitor',
                serviceName: 'MyBooki Monitor',
                checkId: 'test',
                checkName: 'Test alert',
                criticality: 'P3',
                status: 'operational',
                message: `Test alert requested by ${req.user}. No action needed.`,
                openedAt: null,
                resolvedAt: null,
                link: env.MONITOR_PUBLIC_URL ?? null,
            },
            body.data.channel,
        );
        await audit(req.user!, 'alerts.test', { channel: body.data.channel, result: results[0]?.status });
        res.json(results[0] ?? { status: 'skipped' });
    });

    app.get('/api/audit', async (_req, res) => void res.json(await db.selectFrom('audit').selectAll().orderBy('id', 'desc').limit(100).execute()));

    // ------------------------------------------------------------------ Mutations
    app.post('/api/checks/:id/run', async (req: Authed, res) => {
        const definition = getCheck(String(req.params.id));
        if (!definition) return void res.status(404).json({ error: 'Unknown check' });
        const limit = runLimiter.take(req.user!);
        if (!limit.allowed) return void res.status(429).json({ error: 'Too many manual runs. Wait a minute.' });
        const override = await db.selectFrom('check_overrides').selectAll().where('check_id', '=', definition.id).executeTakeFirst();
        const effective = resolveCheck(definition, env, override);
        if (effective.configStatus !== 'ready') return void res.status(409).json({ error: effective.configDetail ?? 'Check is not active' });
        const state = await db.selectFrom('check_state').select(['last_started_at']).where('check_id', '=', definition.id).executeTakeFirst();
        const recentRequest = await db.selectFrom('run_requests').select('requested_at').where('check_id', '=', definition.id).orderBy('id', 'desc').limit(1).executeTakeFirst();
        const lastActivity = Math.max(state?.last_started_at ?? 0, recentRequest?.requested_at ?? 0);
        if (now() - lastActivity < RUN_NOW_COOLDOWN_MS) {
            const wait = Math.ceil((RUN_NOW_COOLDOWN_MS - (now() - lastActivity)) / 1000);
            res.set('Retry-After', String(wait));
            return void res.status(429).json({ error: `This check ran moments ago. Try again in ${wait}s.` });
        }
        await db.insertInto('run_requests').values({ check_id: definition.id, requested_at: now(), requested_by: req.user!, picked_at: null }).execute();
        await audit(req.user!, 'check.run', { check: definition.id });
        res.status(202).json({ queued: true });
    });

    const overrideSchema = z
        .object({
            enabled: z.boolean().nullable().optional(),
            intervalSec: z.number().int().min(10).max(86400).nullable().optional(),
            timeoutMs: z.number().int().min(1000).max(60000).nullable().optional(),
            latencyThresholdMs: z.number().int().min(100).max(60000).nullable().optional(),
        })
        .strict();

    app.patch('/api/checks/:id/override', async (req: Authed, res) => {
        const definition = getCheck(String(req.params.id));
        if (!definition) return void res.status(404).json({ error: 'Unknown check' });
        const body = overrideSchema.safeParse(req.body);
        if (!body.success) return void res.status(400).json({ error: 'Invalid override', detail: body.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) });
        if (body.data.intervalSec != null && body.data.intervalSec < definition.minIntervalSec) {
            return void res.status(400).json({ error: `Minimum interval for this check is ${definition.minIntervalSec}s (${definition.cost === 'free' ? 'rate limits' : 'provider cost'})` });
        }
        const existing = await db.selectFrom('check_overrides').selectAll().where('check_id', '=', definition.id).executeTakeFirst();
        const pick = <T>(key: keyof typeof body.data, current: T | null | undefined) => (key in body.data ? (body.data[key] as T | null) : current ?? null);
        const row = {
            check_id: definition.id,
            enabled: (() => {
                const v = pick<boolean>('enabled', existing?.enabled == null ? null : existing.enabled === 1);
                return v == null ? null : v ? 1 : 0;
            })(),
            interval_sec: pick<number>('intervalSec', existing?.interval_sec),
            timeout_ms: pick<number>('timeoutMs', existing?.timeout_ms),
            latency_threshold_ms: pick<number>('latencyThresholdMs', existing?.latency_threshold_ms),
            updated_at: now(),
            updated_by: req.user!,
        };
        const { check_id: _id, ...update } = row;
        await db.insertInto('check_overrides').values(row).onConflict((oc) => oc.column('check_id').doUpdateSet(update)).execute();
        await audit(req.user!, 'check.override', { check: definition.id, ...body.data });
        res.json(resolveCheck(definition, env, row));
    });

    app.delete('/api/checks/:id/override', async (req: Authed, res) => {
        const definition = getCheck(String(req.params.id));
        if (!definition) return void res.status(404).json({ error: 'Unknown check' });
        await db.deleteFrom('check_overrides').where('check_id', '=', definition.id).execute();
        await audit(req.user!, 'check.override.reset', { check: definition.id });
        res.json({ ok: true });
    });

    app.post('/api/incidents/:id/acknowledge', async (req: Authed, res) => {
        const id = num(req.params.id);
        if (!id) return void res.status(400).json({ error: 'Invalid id' });
        const result = await db.updateTable('incidents').set({ acknowledged_at: now(), acknowledged_by: req.user! }).where('id', '=', id).where('status', '=', 'open').executeTakeFirst();
        if (!Number(result.numUpdatedRows)) return void res.status(404).json({ error: 'No open incident with that id' });
        await audit(req.user!, 'incident.ack', { id });
        res.json({ ok: true });
    });

    app.get('/api/events', (_req, res) => events.add(res));

    app.use('/api', (_req, res) => void res.status(404).json({ error: 'Not found' }));

    // ------------------------------------------------------------------ Static dashboard
    const webDist = path.resolve(env.MONITOR_WEB_DIST || path.join(process.cwd(), '..', 'web', 'dist'));
    if (fs.existsSync(path.join(webDist, 'index.html'))) {
        app.use(express.static(webDist, { index: false, maxAge: '1h', setHeaders: (res, file) => file.endsWith('.html') && res.set('Cache-Control', 'no-cache') }));
        app.get(/.*/, (_req, res) => {
            res.set('Cache-Control', 'no-cache');
            res.sendFile(path.join(webDist, 'index.html'));
        });
    } else {
        app.get('/', (_req, res) => void res.type('text').send('MyBooki Monitor API is running. Build the dashboard with `npm run build` to serve it here.'));
    }

    app.use((error: unknown, _req: Request, res: Response, _next: NextFunction) => {
        if (error instanceof HttpError) return void res.status(error.status).json({ error: error.message });
        if ((error as { type?: string })?.type === 'entity.parse.failed') return void res.status(400).json({ error: 'Invalid JSON' });
        if ((error as { type?: string })?.type === 'entity.too.large') return void res.status(413).json({ error: 'Request too large' });
        logger.error('request failed', { error: error instanceof Error ? error.message : String(error) });
        res.status(500).json({ error: 'Internal error' });
    });

    return app;
}
