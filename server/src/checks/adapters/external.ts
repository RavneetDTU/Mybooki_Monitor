import { check, classifyHttp, defineCheck, joinUrl, missing, ok } from '../helpers.js';
import type { CheckDefinition } from '../types.js';

export const bookiopsHealth = defineCheck({
    id: 'bookiops-health',
    serviceId: 'bookiops',
    provider: 'BookiOps',
    name: 'BookiOps health endpoint',
    description: 'GET a read-only health path on the BookiOps admin dashboard used to onboard restaurants.',
    kind: 'http',
    strategy: 'direct',
    method: 'GET',
    endpoint: '{MONITOR_BOOKIOPS_BASE_URL}{MONITOR_BOOKIOPS_HEALTH_PATH}',
    auth: 'Optional Authorization: Bearer ${MONITOR_BOOKIOPS_TOKEN}',
    expected: 'HTTP 2xx from the operator-supplied read-only health path.',
    coverage: ['network', 'tls', 'http'],
    limitations: ['Only GET is issued. The health path comes from configuration.'],
    defaultIntervalSec: 60,
    latencyThresholdMs: 3000,
    missingConfig: (env) => {
        const gaps = missing(env, ['MONITOR_BOOKIOPS_BASE_URL', 'MONITOR_BOOKIOPS_HEALTH_PATH']);
        return gaps.length ? ['Not Configured — BookiOps production URL and a read-only health path are required'] : [];
    },
    async run({ env, signal, deps }) {
        const headers: Record<string, string> = env.MONITOR_BOOKIOPS_TOKEN ? { Authorization: `Bearer ${env.MONITOR_BOOKIOPS_TOKEN}` } : {};
        const res = await deps.http(joinUrl(env.MONITOR_BOOKIOPS_BASE_URL, env.MONITOR_BOOKIOPS_HEALTH_PATH!), { headers, signal, maxBytes: 64 * 1024 });
        const failure = classifyHttp(res, 'BookiOps');
        if (failure) return failure;
        return ok(`BookiOps health endpoint answered HTTP ${res.status}`, [check('HTTP 2xx', true)], { httpStatus: res.status });
    },
});

export const externalChecks: CheckDefinition[] = [bookiopsHealth];
