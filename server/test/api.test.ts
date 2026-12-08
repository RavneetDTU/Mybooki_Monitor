import http from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword } from '../src/lib/auth.js';
import { buildRuntime, type Runtime } from '../src/main.js';
import { testEnv } from './helpers.js';

const PASSWORD = 'correct-horse-battery-staple';
const HASH = hashPassword(PASSWORD);
const CSRF = { 'X-Requested-With': 'mybooki-monitor' };

const runtimes: Runtime[] = [];
afterEach(async () => {
    while (runtimes.length) await runtimes.pop()!.close();
});

async function api(extra: Record<string, string> = {}) {
    const env = testEnv({ MONITOR_ROLE: 'api', MONITOR_ADMIN_USERNAME: 'admin', MONITOR_ADMIN_PASSWORD_HASH: HASH, MONITOR_STATUS_TOKEN: 'status-token-1234567890', ...extra });
    const runtime = await buildRuntime(env);
    runtimes.push(runtime);
    return runtime;
}

async function login(runtime: Runtime) {
    const agent = request.agent(runtime.app!);
    await agent.post('/api/auth/login').send({ username: 'admin', password: PASSWORD }).expect(200);
    return agent;
}

describe('HTTP API', () => {
    it('20. requires a session for every data endpoint', async () => {
        const runtime = await api();
        for (const path of ['/api/overview', '/api/services', '/api/checks', '/api/inventory', '/api/logs', '/api/incidents', '/api/settings', '/api/estimates', '/api/events']) {
            await request(runtime.app!).get(path).expect(401);
        }
        await request(runtime.app!).post('/api/checks/phone-root/run').set(CSRF).expect(401);
    });

    it('20b. rejects wrong credentials and issues an httpOnly SameSite=Strict cookie on success', async () => {
        const runtime = await api();
        await request(runtime.app!).post('/api/auth/login').send({ username: 'admin', password: 'wrong' }).expect(401);
        await request(runtime.app!).post('/api/auth/login').send({ username: 'root', password: PASSWORD }).expect(401);
        const res = await request(runtime.app!).post('/api/auth/login').send({ username: 'admin', password: PASSWORD }).expect(200);
        const cookie = String(res.headers['set-cookie']);
        expect(cookie).toContain('HttpOnly');
        expect(cookie).toContain('SameSite=Strict');
    });

    it('20c. rejects tampered session cookies', async () => {
        const runtime = await api();
        const res = await request(runtime.app!).post('/api/auth/login').send({ username: 'admin', password: PASSWORD });
        const token = String(res.headers['set-cookie']).match(/mm_session=([^;]+)/)![1];
        const [payload, sig] = decodeURIComponent(token).split('.');
        const forged = Buffer.from(JSON.stringify({ u: 'admin', iat: 0, exp: Date.now() + 1e9 })).toString('base64url');
        await request(runtime.app!).get('/api/overview').set('Cookie', `mm_session=${forged}.${sig}`).expect(401);
        await request(runtime.app!).get('/api/overview').set('Cookie', `mm_session=${payload}.${sig}`).expect(200);
    });

    it('20d. refuses mutations without the CSRF header', async () => {
        const runtime = await api();
        const agent = await login(runtime);
        await agent.put('/api/settings').send({ monitoring: { paused: true } }).expect(403);
        await agent.put('/api/settings').set(CSRF).send({ monitoring: { paused: true } }).expect(200);
    });

    it('23. rate limits login attempts', async () => {
        const runtime = await api();
        const statuses: number[] = [];
        for (let i = 0; i < 7; i += 1) statuses.push((await request(runtime.app!).post('/api/auth/login').send({ username: 'admin', password: 'nope' })).status);
        expect(statuses.slice(0, 5).every((s) => s === 401)).toBe(true);
        expect(statuses[6]).toBe(429);
    });

    it('23b. enforces the run-now cooldown and refuses checks that are not configured', async () => {
        const runtime = await api({ MONITOR_TEST_RESTAURANT_ID: '1' });
        const agent = await login(runtime);
        await agent.post('/api/checks/openai-models/run').set(CSRF).expect(409);
        await agent.post('/api/checks/phone-root/run').set(CSRF).expect(202);
        const again = await agent.post('/api/checks/phone-root/run').set(CSRF).expect(429);
        expect(again.headers['retry-after']).toBeDefined();
        await agent.post('/api/checks/does-not-exist/run').set(CSRF).expect(404);
    });

    it('validates check overrides against the minimum interval', async () => {
        const runtime = await api({ MONITOR_OPENAI_API_KEY: 'sk-test-0000000000000000000000' });
        const agent = await login(runtime);
        await agent.patch('/api/checks/openai-chat-inference/override').set(CSRF).send({ intervalSec: 60 }).expect(400);
        const res = await agent.patch('/api/checks/openai-chat-inference/override').set(CSRF).send({ intervalSec: 1800 }).expect(200);
        expect(res.body.intervalSec).toBe(1800);
        await agent.patch('/api/checks/openai-chat-inference/override').set(CSRF).send({ url: 'https://evil.example.com' }).expect(400);
    });

    it('exposes liveness, readiness and scheduler health, with details only for the status token', async () => {
        const runtime = await api();
        await request(runtime.app!).get('/api/health/live').expect(200, { status: 'ok' });
        await request(runtime.app!).get('/api/health/ready').expect(200);
        const anon = await request(runtime.app!).get('/api/health/scheduler');
        expect(anon.status).toBe(503);
        expect(Object.keys(anon.body)).toEqual(['status']);
        const detailed = await request(runtime.app!).get('/api/health/scheduler').set('Authorization', 'Bearer status-token-1234567890');
        expect(detailed.body).toHaveProperty('pendingChecks');
    });

    it('monitors only phone server, PayFast, Twilio, OpenAI and BookiOps', async () => {
        const runtime = await api();
        const agent = await login(runtime);
        const res = await agent.get('/api/services').expect(200);
        expect(res.body.map((service: { id: string }) => service.id).sort()).toEqual(['bookiops', 'openai', 'payfast', 'phone-server', 'twilio']);
        const checks = await agent.get('/api/checks').expect(200);
        expect(checks.body.map((check: { id: string }) => check.id).sort()).toEqual([
            'bookiops-health',
            'openai-chat-inference',
            'openai-models',
            'openai-sip-config',
            'openai-sip-tls',
            'openai-transcription',
            'payfast-api-ping',
            'payfast-site',
            'phone-root',
            'twilio-account-status',
            'twilio-number-voice-config',
        ]);
        await agent.get('/api/services/wait').expect(404);
        await agent.get('/api/services/dashboard').expect(404);
    });

    it('18. streams new results to dashboard clients over SSE', async () => {
        const runtime = await api();
        await runtime.events!.start();
        const server = http.createServer(runtime.app!).listen(0);
        const port = (server.address() as AddressInfo).port;
        const loginRes = await request(runtime.app!).post('/api/auth/login').send({ username: 'admin', password: PASSWORD });
        const sessionCookie = String(loginRes.headers['set-cookie']).split(';')[0];

        const received = await new Promise<string>((resolve, reject) => {
            const req = http.get({ port, path: '/api/events', headers: { Cookie: sessionCookie } }, (res) => {
                let buffer = '';
                res.on('data', async (chunk) => {
                    buffer += chunk.toString();
                    if (buffer.includes('event: hello') && !buffer.includes('inserted')) {
                        buffer += 'inserted';
                        // A result row written by any scheduler process is picked up by the API poller.
                        const db = (runtime as unknown as { events: { db: import('../src/db/index.js').Db } }).events.db;
                        await db.insertInto('check_results').values({ check_id: 'phone-root', service_id: 'phone-server', started_at: Date.now(), finished_at: Date.now(), latency_ms: 12, status: 'operational', http_status: 200, error_category: null, message: 'mock', validations_json: null, metrics_json: null, attempts: 1, trigger: 'test', instance_id: 'test' }).execute();
                        await runtime.events!.poll();
                    }
                    if (buffer.includes('event: results')) {
                        req.destroy();
                        resolve(buffer);
                    }
                });
            });
            req.on('error', (error) => (String(error).includes('socket hang up') ? undefined : reject(error)));
            setTimeout(() => reject(new Error('no SSE event')), 4000);
        });
        server.close();
        expect(received).toContain('"checkId":"phone-root"');
    });

    it('never exposes credential values through the settings endpoint', async () => {
        const runtime = await api({ MONITOR_OPENAI_API_KEY: 'sk-proj-supersecretvalue1234567890', MONITOR_TWILIO_AUTH_TOKEN: 'twilio-secret-token-value' });
        const agent = await login(runtime);
        const res = await agent.get('/api/settings').expect(200);
        const text = JSON.stringify(res.body);
        expect(text).not.toContain('supersecretvalue');
        expect(text).not.toContain('twilio-secret-token-value');
        expect(res.body.configuration.find((c: { label: string }) => c.label === 'OpenAI').configured).toBe(true);
    });
});
