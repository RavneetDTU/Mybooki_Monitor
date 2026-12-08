import { describe, expect, it } from 'vitest';
import { bookiopsHealth } from '../src/checks/adapters/external.js';
import { phoneRoot } from '../src/checks/adapters/mybooki.js';
import { openaiModels } from '../src/checks/adapters/openai.js';
import { twilioAccount } from '../src/checks/adapters/twilio.js';
import { ALL_CHECKS } from '../src/checks/index.js';
import { resolveCheck } from '../src/engine/effective.js';
import { executeCheck } from '../src/engine/runner.js';
import type { CheckDefinition } from '../src/checks/types.js';
import { FakeClock, OPENAI_MODELS, fakeDeps, mockHttp, response, testEnv } from './helpers.js';

const openaiEnv = testEnv({ MONITOR_OPENAI_API_KEY: 'sk-test-abcdefghijklmnopqrstuvwxyz123456' });

async function run(definition: CheckDefinition, routes: Parameters<typeof mockHttp>[0], env = openaiEnv, extra: Partial<Parameters<typeof executeCheck>[1]> = {}) {
    const { http, calls } = mockHttp(routes);
    const result = await executeCheck(definition, {
        env,
        deps: fakeDeps({ http }),
        timeoutMs: 200,
        latencyThresholdMs: definition.latencyThresholdMs,
        sleep: async () => undefined,
        ...extra,
    });
    return { result, calls };
}

describe('provider adapters (mocked responses)', () => {
    it('1. reports operational for a successful API check', async () => {
        const { result } = await run(openaiModels, [['/models', response(200, OPENAI_MODELS)]]);
        expect(result.status).toBe('operational');
        expect(result.httpStatus).toBe(200);
        expect(result.validations?.every((v) => v.passed)).toBe(true);
    });

    it('2. classifies invalid credentials as auth_failed', async () => {
        const { result } = await run(openaiModels, [['/models', response(401, { error: { message: 'Incorrect API key provided: sk-test-abc...', type: 'invalid_request_error' } })]]);
        expect(result.status).toBe('auth_failed');
        expect(result.errorCategory).toBe('auth');
        expect(result.message).not.toContain('sk-test-abcdefghijklmnop');
    });

    it('4. maps HTTP 403 to auth_failed', async () => {
        const env = testEnv({ MONITOR_TWILIO_ACCOUNT_SID: `AC${'0'.repeat(32)}`, MONITOR_TWILIO_AUTH_TOKEN: 'token' });
        const { result } = await run(twilioAccount, [['api.twilio.com', response(403, { code: 20003, message: 'Authenticate' })]], env);
        expect(result.status).toBe('auth_failed');
        expect(result.httpStatus).toBe(403);
    });

    it('5. maps HTTP 429 to degraded with Retry-After', async () => {
        const { result } = await run(openaiModels, [['/models', response(429, { error: { message: 'Rate limit' } }, { 'retry-after': '120' })]]);
        expect(result.status).toBe('degraded');
        expect(result.errorCategory).toBe('rate_limited');
        expect(result.retryAfterSec).toBe(120);
    });

    it('6. maps HTTP 500 and 503 to down and retries transient failures once', async () => {
        const { result, calls } = await run(phoneRoot, [['phone.booki.co.za', response(503, 'Service Unavailable')]]);
        expect(result.status).toBe('down');
        expect(result.errorCategory).toBe('server_error');
        expect(calls.length).toBe(2);
        expect(result.attempts).toBe(2);

        let n = 0;
        const flaky = await run(phoneRoot, [['phone.booki.co.za', () => (++n === 1 ? response(500, 'boom') : response(200, { message: 'Server is running!' }))]]);
        expect(flaky.result.status).toBe('operational');
        expect(flaky.result.attempts).toBe(2);
    });

    it('6b. does not retry authentication failures', async () => {
        const { calls } = await run(openaiModels, [['/models', response(401, {})]]);
        expect(calls.length).toBe(1);
    });

    it('7. reports a network timeout as down/timeout', async () => {
        const { result } = await run(phoneRoot, [['phone.booki.co.za', 'hang']]);
        expect(result.status).toBe('down');
        expect(result.errorCategory).toBe('timeout');
    });

    it('8. rejects invalid response structures', async () => {
        const html = await run(phoneRoot, [['phone.booki.co.za', response(200, '<html>maintenance</html>')]]);
        expect(html.result.status).toBe('down');
        expect(html.result.errorCategory).toBe('invalid_response');
    });

    it('9. downgrades slow successful responses to degraded/high_latency', async () => {
        const clock = new FakeClock();
        const { http } = mockHttp([['phone.booki.co.za', () => { clock.advance(5000); return response(200, { message: 'Server is running!' }); }]]);
        const result = await executeCheck(phoneRoot, { env: openaiEnv, deps: fakeDeps({ http }), timeoutMs: 10000, latencyThresholdMs: 1500, now: clock.now });
        expect(result.status).toBe('degraded');
        expect(result.errorCategory).toBe('high_latency');
        expect(result.latencyMs).toBe(5000);
    });

    it('10. marks checks with missing environment variables as not configured without running them', () => {
        const env = testEnv();
        const resolved = resolveCheck(openaiModels, env);
        expect(resolved.configStatus).toBe('not_configured');
        expect(resolved.missing).toContain('MONITOR_OPENAI_API_KEY');
        const bookiops = resolveCheck(bookiopsHealth, env);
        expect(bookiops.configDetail).toContain('Not Configured — BookiOps production URL and a read-only health path are required');
        // Every check must evaluate configuration without throwing when nothing is set.
        for (const check of ALL_CHECKS) expect(() => resolveCheck(check, env)).not.toThrow();
    });

    it('11. isolates individual provider failures (adapter crash becomes a down result, not an exception)', async () => {
        const broken: CheckDefinition = { ...phoneRoot, id: 'broken', run: async () => { throw new TypeError('boom'); } };
        const result = await executeCheck(broken, { env: openaiEnv, deps: fakeDeps(), timeoutMs: 1000, latencyThresholdMs: 1000 });
        expect(result.status).toBe('down');
        expect(result.errorCategory).toBe('internal');
    });

});

describe('registry safety', () => {
    it('never issues mutating methods to MyBooki production hosts', () => {
        const readOnly = ['GET', 'DNS', 'TLS', 'WSS'];
        const writes = ALL_CHECKS.filter((c) => c.provider === 'MyBooki' && !readOnly.includes(c.method) && c.defaultEnabled !== false);
        expect(writes.map((c) => `${c.id}:${c.method}`)).toEqual([]);
    });

    it('keeps every check id unique and every metered check off the 60 s schedule', () => {
        expect(new Set(ALL_CHECKS.map((c) => c.id)).size).toBe(ALL_CHECKS.length);
        for (const check of ALL_CHECKS.filter((c) => c.cost !== 'free')) {
            expect(check.defaultIntervalSec, check.id).toBeGreaterThanOrEqual(300);
            expect(check.retry.attempts, check.id).toBe(0);
        }
    });
});
