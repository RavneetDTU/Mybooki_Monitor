import { CheckError } from '../../lib/http.js';
import { authFailed, check, classifyHttp, defineCheck, degraded, down, invalid, missing, ok, requireJson } from '../helpers.js';
import type { CheckDefinition, CheckOutcome } from '../types.js';

const BASE = 'https://api.openai.com/v1';
const OPENAI_AUTH = 'Authorization: Bearer ${MONITOR_OPENAI_API_KEY}';

function headers(key: string | undefined, json = true): Record<string, string> {
    return { Authorization: `Bearer ${key}`, ...(json ? { 'Content-Type': 'application/json' } : {}) };
}

export const openaiModels = defineCheck({
    id: 'openai-models',
    serviceId: 'openai-api',
    provider: 'OpenAI',
    name: 'API key and model access',
    description: 'Lists models with the monitoring key and confirms every model MyBooki calls is visible to the project.',
    kind: 'http',
    strategy: 'direct',
    method: 'GET',
    endpoint: `${BASE}/models`,
    auth: OPENAI_AUTH,
    expected: 'HTTP 200 with a data[] list containing every model in MONITOR_OPENAI_REQUIRED_MODELS.',
    coverage: ['network', 'tls', 'http', 'authentication', 'configuration'],
    limitations: ['A listed model does not prove inference, Realtime, or Whisper work. Those have their own checks.'],
    defaultIntervalSec: 60,
    latencyThresholdMs: 2500,
    costNote: 'OpenAI does not bill model-list requests (confirm on your billing page).',
    missingConfig: (env) => missing(env, ['MONITOR_OPENAI_API_KEY']),
    async run({ env, signal, deps }) {
        const res = await deps.http(`${BASE}/models`, { headers: headers(env.MONITOR_OPENAI_API_KEY, false), signal, maxBytes: 512 * 1024 });
        const failure = classifyHttp(res, 'OpenAI');
        if (failure) return failure;
        const body = requireJson<{ data?: Array<{ id?: string }> }>(res, 'OpenAI /models');
        if (!Array.isArray(body.data)) return invalid('OpenAI /models response has no data[] array', res.status);
        const ids = new Set(body.data.map((model) => model.id));
        const required = env.MONITOR_OPENAI_REQUIRED_MODELS;
        const absent = required.filter((model) => !ids.has(model));
        const validations = [
            check('data[] present', true, `${body.data.length} models visible`),
            ...required.map((model) => check(`model ${model} visible`, ids.has(model))),
        ];
        if (absent.length) {
            return degraded('config', `Key works but ${absent.length} required model(s) are not visible: ${absent.join(', ')}`, {
                httpStatus: res.status,
                validations,
            });
        }
        return ok(`Key accepted; ${required.length} required models visible`, validations, { httpStatus: res.status, metrics: { modelCount: body.data.length } });
    },
});

async function chatOnce(model: string, ctx: Parameters<CheckDefinition['run']>[0], useLegacyTokens = false): Promise<CheckOutcome & { tokens?: number }> {
    const { env, signal, deps } = ctx;
    const body: Record<string, unknown> = {
        model,
        messages: [{ role: 'user', content: 'Health check. Reply with the single word OK.' }],
    };
    body[useLegacyTokens ? 'max_tokens' : 'max_completion_tokens'] = 5;
    const res = await deps.http(`${BASE}/chat/completions`, {
        method: 'POST',
        headers: headers(env.MONITOR_OPENAI_API_KEY),
        body: JSON.stringify(body),
        signal,
    });
    if (res.status === 400 && !useLegacyTokens && /max_completion_tokens/.test(res.text)) {
        return chatOnce(model, ctx, true);
    }
    const failure = classifyHttp(res, `OpenAI chat (${model})`);
    if (failure) return failure;
    const json = requireJson<{ choices?: Array<{ message?: { content?: string | null } }>; usage?: { total_tokens?: number } }>(res, 'OpenAI chat');
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
        return invalid(`OpenAI chat (${model}) returned no message content`, res.status);
    }
    return { ...ok(`${model} generated a reply`), httpStatus: res.status, tokens: json.usage?.total_tokens };
}

export const openaiChat = defineCheck({
    id: 'openai-chat-inference',
    serviceId: 'openai-chat',
    provider: 'OpenAI',
    name: 'Chat inference (production models)',
    description:
        'Sends a five-token synthetic prompt to each chat model MyBooki uses (gpt-4o-mini for the widget, gpt-4.1-mini for WhatsApp and marketing, gpt-4 for post-call extraction) and checks a reply is generated.',
    kind: 'synthetic',
    strategy: 'synthetic',
    method: 'POST',
    endpoint: `${BASE}/chat/completions`,
    auth: OPENAI_AUTH,
    expected: 'HTTP 200 with choices[0].message.content non-empty for every model in MONITOR_OPENAI_CHAT_MODELS.',
    coverage: ['authentication', 'ai_inference'],
    limitations: [
        'Proves the models answer a trivial prompt. It does not exercise the MyBooki booking prompts or tools.',
        'Does not prove Realtime voice works.',
    ],
    defaultIntervalSec: 900,
    minIntervalSec: 300,
    defaultTimeoutMs: 30000,
    latencyThresholdMs: 12000,
    retry: { attempts: 0, delayMs: 0 },
    cost: 'metered_low',
    costNote: 'Billed per token. Roughly 20 input and up to 5 output tokens per model per run.',
    requestsPerRun: 3,
    missingConfig: (env) => missing(env, ['MONITOR_OPENAI_API_KEY', 'MONITOR_OPENAI_CHAT_MODELS']),
    async run(ctx) {
        const results: Array<CheckOutcome & { model: string; tokens?: number }> = [];
        for (const model of ctx.env.MONITOR_OPENAI_CHAT_MODELS) {
            try {
                results.push({ model, ...(await chatOnce(model, ctx)) });
            } catch (error) {
                if (ctx.signal.aborted) throw error;
                const err = error as CheckError;
                results.push({ model, status: 'down', errorCategory: err.category || 'network', message: `${model}: ${err.message}` });
            }
        }
        const validations = results.map((result) => check(`${result.model} replied`, result.status === 'operational', result.status === 'operational' ? undefined : result.message));
        const failed = results.filter((result) => result.status !== 'operational');
        const tokens = results.reduce((sum, result) => sum + (result.tokens || 0), 0);
        if (!failed.length) return ok(`All ${results.length} chat models replied`, validations, { metrics: { tokens } });
        const auth = failed.find((result) => result.status === 'auth_failed');
        if (auth) return authFailed(auth.message, { validations, httpStatus: auth.httpStatus });
        if (failed.length === results.length) return { ...failed[0], validations, message: `No chat model replied. ${failed[0].message}` };
        return degraded(failed[0].errorCategory || 'server_error', `${failed.length} of ${results.length} chat models failed: ${failed.map((f) => f.message).join('; ')}`, { validations });
    },
});

/** 1 second, 16 kHz mono PCM WAV with a quiet tone. Synthetic: never customer audio. */
export function syntheticWav(): Uint8Array {
    const sampleRate = 16000;
    const samples = sampleRate;
    const buffer = Buffer.alloc(44 + samples * 2);
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(36 + samples * 2, 4);
    buffer.write('WAVE', 8);
    buffer.write('fmt ', 12);
    buffer.writeUInt32LE(16, 16);
    buffer.writeUInt16LE(1, 20);
    buffer.writeUInt16LE(1, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * 2, 28);
    buffer.writeUInt16LE(2, 32);
    buffer.writeUInt16LE(16, 34);
    buffer.write('data', 36);
    buffer.writeUInt32LE(samples * 2, 40);
    for (let i = 0; i < samples; i += 1) {
        buffer.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / sampleRate) * 2000), 44 + i * 2);
    }
    return new Uint8Array(buffer);
}

export const openaiTranscription = defineCheck({
    id: 'openai-transcription',
    serviceId: 'openai-transcription',
    provider: 'OpenAI',
    name: 'Whisper transcription',
    description: 'Uploads a generated one-second tone to /v1/audio/transcriptions with whisper-1 (the model transcription.js uses) and checks a text field comes back.',
    kind: 'synthetic',
    strategy: 'synthetic',
    method: 'POST',
    endpoint: `${BASE}/audio/transcriptions`,
    auth: OPENAI_AUTH,
    expected: 'HTTP 200 with a string text field (may be empty for a tone).',
    coverage: ['authentication', 'transcription'],
    limitations: ['Uses a synthetic tone, so recognition accuracy is not measured. Recording download from Twilio is not tested.'],
    defaultIntervalSec: 3600,
    minIntervalSec: 900,
    defaultTimeoutMs: 30000,
    latencyThresholdMs: 15000,
    retry: { attempts: 0, delayMs: 0 },
    cost: 'metered_low',
    costNote: 'Billed per audio minute; each run sends one second of audio.',
    missingConfig: (env) => missing(env, ['MONITOR_OPENAI_API_KEY']),
    async run({ env, signal, deps }) {
        const form = new FormData();
        form.append('file', new Blob([syntheticWav()], { type: 'audio/wav' }), 'monitor-tone.wav');
        form.append('model', env.MONITOR_OPENAI_TRANSCRIPTION_MODEL);
        const res = await deps.http(`${BASE}/audio/transcriptions`, { method: 'POST', headers: headers(env.MONITOR_OPENAI_API_KEY, false), body: form, signal });
        const failure = classifyHttp(res, 'OpenAI transcription');
        if (failure) return failure;
        const body = requireJson<{ text?: unknown }>(res, 'OpenAI transcription');
        if (typeof body.text !== 'string') return invalid('Transcription response has no text field', res.status);
        return ok(`${env.MONITOR_OPENAI_TRANSCRIPTION_MODEL} returned a transcript`, [check('text field is a string', true)], { httpStatus: res.status });
    },
});

export const openaiSipConfig = defineCheck({
    id: 'openai-sip-config',
    serviceId: 'openai-sip',
    provider: 'OpenAI',
    name: 'SIP project configuration',
    description:
        'Confirms the OpenAI project id used in sip:{OPENAI_PROJECT_ID}@sip.api.openai.com (server.js) is set and well formed. No call is placed.',
    kind: 'config',
    strategy: 'passive',
    method: 'CONFIG',
    endpoint: 'sip:${MONITOR_OPENAI_PROJECT_ID}@sip.api.openai.com;transport=tls',
    auth: 'None (configuration only)',
    expected: 'Project id matches proj_… format.',
    coverage: ['configuration'],
    limitations: [
        'Only checks the monitor copy of the project id. Keep it equal to the phone server OPENAI_PROJECT_ID.',
        'Answering a real SIP call requires a live inbound call; never automated.',
    ],
    defaultIntervalSec: 3600,
    defaultTimeoutMs: 1000,
    retry: { attempts: 0, delayMs: 0 },
    requestsPerRun: 0,
    missingConfig: (env) => missing(env, ['MONITOR_OPENAI_PROJECT_ID']),
    async run({ env }) {
        const valid = /^proj_[A-Za-z0-9]+$/.test(env.MONITOR_OPENAI_PROJECT_ID || '');
        if (!valid) return down('config', 'MONITOR_OPENAI_PROJECT_ID does not look like proj_…');
        return ok('SIP project id is configured', [check('proj_ format', true)]);
    },
});

export const openaiSipTls = defineCheck({
    id: 'openai-sip-tls',
    serviceId: 'openai-sip',
    provider: 'OpenAI',
    name: 'SIP endpoint reachability (TLS 5061)',
    description: 'Opens a TLS connection to sip.api.openai.com:5061 (the transport=tls target Twilio dials) and validates the certificate.',
    kind: 'tls',
    strategy: 'indirect',
    method: 'TLS',
    endpoint: 'sip.api.openai.com:5061',
    auth: 'None',
    expected: 'TLS handshake succeeds with a trusted certificate.',
    coverage: ['dns', 'network', 'tls'],
    limitations: ['Twilio reaches this host from its own network. A pass from the monitor host is a strong but indirect signal.'],
    defaultIntervalSec: 900,
    defaultTimeoutMs: 8000,
    latencyThresholdMs: 3000,
    missingConfig: () => [],
    async run({ deps, timeoutMs }) {
        const result = await deps.tlsProbe('sip.api.openai.com', 5061, timeoutMs);
        if (!result.authorized) return down('tls', `TLS to sip.api.openai.com:5061 not trusted (${result.authorizationError || 'unknown'})`);
        return ok('TLS handshake with sip.api.openai.com:5061 succeeded', [check('certificate trusted', true, result.validTo)]);
    },
});

export const openaiChecks: CheckDefinition[] = [openaiModels, openaiChat, openaiTranscription, openaiSipConfig, openaiSipTls];
