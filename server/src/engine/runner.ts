import type { MonitorEnv } from '../config/env.js';
import { CheckError } from '../lib/http.js';
import { redact } from '../lib/redact.js';
import type { CheckDefinition, CheckDeps, CheckOutcome, ErrorCategory } from '../checks/types.js';

export interface ExecutionResult extends CheckOutcome {
    startedAt: number;
    finishedAt: number;
    latencyMs: number;
    attempts: number;
}

export interface ExecuteOptions {
    env: MonitorEnv;
    deps: CheckDeps;
    timeoutMs: number;
    latencyThresholdMs: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    /** Aborts in-flight work on shutdown. */
    shutdownSignal?: AbortSignal;
}

const RETRYABLE: ErrorCategory[] = ['timeout', 'network', 'server_error'];

export function outcomeFromError(error: unknown): CheckOutcome {
    if (error instanceof CheckError) {
        const message = redact(error.message);
        if (error.category === 'auth') return { status: 'auth_failed', errorCategory: 'auth', message, httpStatus: error.httpStatus };
        if (error.category === 'rate_limited') return { status: 'degraded', errorCategory: 'rate_limited', message, httpStatus: error.httpStatus };
        return { status: 'down', errorCategory: error.category, message, httpStatus: error.httpStatus };
    }
    const message = redact(error instanceof Error ? error.message : String(error));
    return { status: 'down', errorCategory: 'internal', message: `Check failed unexpectedly: ${message}` };
}

function retryable(outcome: CheckOutcome) {
    return outcome.status === 'down' && !!outcome.errorCategory && RETRYABLE.includes(outcome.errorCategory);
}

/** Runs one check with timeout, bounded retries for transient failures, and latency classification. Never throws. */
export async function executeCheck(definition: CheckDefinition, options: ExecuteOptions): Promise<ExecutionResult> {
    const now = options.now ?? Date.now;
    const sleep = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    const startedAt = now();
    const maxAttempts = 1 + Math.max(0, definition.retry.attempts);
    let outcome: CheckOutcome = { status: 'down', errorCategory: 'internal', message: 'Check did not run' };
    let attempts = 0;
    let attemptStart = startedAt;
    let latencyMs = 0;

    while (attempts < maxAttempts) {
        attempts += 1;
        attemptStart = now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), options.timeoutMs);
        const onShutdown = () => controller.abort();
        options.shutdownSignal?.addEventListener('abort', onShutdown, { once: true });
        try {
            outcome = await Promise.race([
                definition.run({ env: options.env, signal: controller.signal, timeoutMs: options.timeoutMs, deps: options.deps, now }),
                new Promise<never>((_, reject) => {
                    controller.signal.addEventListener('abort', () => reject(new CheckError('timeout', `Timed out after ${options.timeoutMs} ms`)), { once: true });
                }),
            ]);
        } catch (error) {
            outcome = outcomeFromError(error);
        } finally {
            clearTimeout(timer);
            options.shutdownSignal?.removeEventListener('abort', onShutdown);
        }
        latencyMs = Math.max(0, now() - attemptStart);
        if (!retryable(outcome) || attempts >= maxAttempts || options.shutdownSignal?.aborted) break;
        await sleep(definition.retry.delayMs);
    }

    if (outcome.status === 'operational' && latencyMs > options.latencyThresholdMs) {
        outcome = {
            ...outcome,
            status: 'degraded',
            errorCategory: 'high_latency',
            message: `${outcome.message} (slow: ${latencyMs} ms, threshold ${options.latencyThresholdMs} ms)`,
        };
    }

    return {
        ...outcome,
        message: redact(outcome.message, 500),
        validations: outcome.validations?.map((v) => ({ name: redact(v.name, 120), passed: v.passed, detail: v.detail ? redact(v.detail, 200) : undefined })),
        startedAt,
        finishedAt: now(),
        latencyMs,
        attempts,
    };
}
