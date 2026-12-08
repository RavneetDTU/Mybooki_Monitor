import { check, classifyHttp, defineCheck, invalid, missing, ok } from '../helpers.js';
import type { CheckDefinition } from '../types.js';

export const phoneRoot = defineCheck({
    id: 'phone-root',
    serviceId: 'phone-server',
    provider: 'MyBooki',
    name: 'Phone server is up',
    description: 'GET / on phone.booki.co.za. server.js answers {"message":"Server is running!"}. The booking APIs run in this process, so this host being up means those APIs are up.',
    kind: 'http',
    strategy: 'direct',
    method: 'GET',
    endpoint: '{MONITOR_PHONE_BASE_URL}/',
    auth: 'None',
    expected: 'HTTP 200 JSON {"message":"Server is running!"}',
    coverage: ['dns', 'tls', 'network', 'http'],
    limitations: ['One liveness check for the whole phone server. Individual routes on this host are not polled.'],
    defaultIntervalSec: 60,
    latencyThresholdMs: 2000,
    missingConfig: (env) => missing(env, ['MONITOR_PHONE_BASE_URL']),
    async run({ env, signal, deps }) {
        const res = await deps.http(`${env.MONITOR_PHONE_BASE_URL}/`, { signal, maxBytes: 4096 });
        const failure = classifyHttp(res, 'Phone server');
        if (failure) return failure;
        const body = res.json<{ message?: string }>();
        const passed = body?.message === 'Server is running!';
        if (!passed) return invalid('Phone server answered but not with the expected liveness JSON', res.status, [check('message = Server is running!', false)]);
        return ok('Phone server process is running', [check('message = Server is running!', true)], { httpStatus: res.status });
    },
});

export const mybookiChecks: CheckDefinition[] = [phoneRoot];
