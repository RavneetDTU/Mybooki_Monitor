import { describe, expect, it } from 'vitest';
import { buildAllowlist } from '../src/checks/deps.js';
import { CheckError, HostAllowlist, createHttpClient } from '../src/lib/http.js';
import { maskId, redact, registerSecret } from '../src/lib/redact.js';
import { testEnv } from './helpers.js';

describe('22. secret redaction', () => {
    it('removes provider keys, tokens, phone numbers and emails from messages', () => {
        const twilioAccountSid = `AC${'0123456789abcdef'.repeat(2)}`;
        const samples = [
            'Incorrect API key provided: sk-proj-AbCdEf1234567890AbCdEf1234567890',
            'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.signature',
            'token EAAGm0PX4ZCpsBAKZCZBZA0123456789abcdef expired',
            'access ya29.a0AfH6SMBexampleexampleexample',
            'refresh 1//0gExampleRefreshTokenValue123456',
            `account ${twilioAccountSid}`,
            'call +27821234567 or email owner@restaurant.co.za',
            '{"client_secret":"abc123","password":"hunter2"}',
        ];
        for (const sample of samples) {
            const out = redact(sample);
            expect(out).not.toMatch(/sk-proj-AbCd|eyJhbGci|EAAGm0PX4|ya29\.a0|1\/\/0gEx|\+27821234567|owner@restaurant|abc123|hunter2/);
            expect(out).not.toContain(twilioAccountSid);
        }
    });

    it('removes registered secret values wherever they appear', () => {
        registerSecret('plain-looking-secret-value');
        expect(redact('error with plain-looking-secret-value inside')).not.toContain('plain-looking-secret-value');
    });

    it('masks identifiers', () => {
        expect(maskId('1234567890')).not.toContain('1234567');
    });
});

describe('SSRF protection', () => {
    const fetchSpy = async () => new Response('ok', { status: 200 });

    it('blocks hosts that are not on the allowlist', async () => {
        const client = createHttpClient(new HostAllowlist(['api.openai.com']), fetchSpy as unknown as typeof fetch);
        await expect(client('https://169.254.169.254/latest/meta-data', { signal: new AbortController().signal })).rejects.toBeInstanceOf(CheckError);
        await expect(client('https://evil.example.com/', { signal: new AbortController().signal })).rejects.toThrow(/allowlist/);
    });

    it('blocks plain http to remote hosts', async () => {
        const client = createHttpClient(new HostAllowlist(['api.openai.com']), fetchSpy as unknown as typeof fetch);
        await expect(client('http://api.openai.com/v1/models', { signal: new AbortController().signal })).rejects.toThrow(/non-HTTPS/);
    });

    it('re-checks every redirect hop against the allowlist', async () => {
        const redirecting = async () => new Response(null, { status: 302, headers: { location: 'https://internal.corp/admin' } });
        const client = createHttpClient(new HostAllowlist(['booki.co.za']), redirecting as unknown as typeof fetch);
        await expect(client('https://booki.co.za/', { signal: new AbortController().signal })).rejects.toThrow(/allowlist/);
    });

    it('builds the allowlist only from fixed provider hosts and configured MyBooki targets', () => {
        const list = buildAllowlist(testEnv()).list();
        expect(list).toContain('phone.booki.co.za');
        expect(list).toContain('api.openai.com');
        expect(list.some((h) => h.includes('localhost') || h.startsWith('169.254'))).toBe(false);
    });

    it('rejects configured URLs with embedded credentials or non-https schemes', () => {
        expect(() => testEnv({ MONITOR_PHONE_BASE_URL: 'https://user:pass@phone.booki.co.za' })).toThrow(/credentials/);
        expect(() => testEnv({ MONITOR_PHONE_BASE_URL: 'http://phone.booki.co.za' })).toThrow(/https/);
        expect(() => testEnv({ MONITOR_BOOKIOPS_HEALTH_PATH: '//evil.example.com' })).toThrow();
    });
});
