import os from 'node:os';
import crypto from 'node:crypto';
import { z } from 'zod';

const bool = (fallback: boolean) =>
    z
        .string()
        .optional()
        .transform((value) => {
            if (value === undefined || value.trim() === '') return fallback;
            return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
        });

const optionalBool = z
    .string()
    .optional()
    .transform((value) => {
        if (value === undefined || value.trim() === '') return undefined;
        return ['1', 'true', 'yes', 'on'].includes(value.trim().toLowerCase());
    });

const str = z
    .string()
    .optional()
    .transform((value) => (value === undefined || value.trim() === '' ? undefined : value.trim()));

const list = (fallback: string[]) =>
    z
        .string()
        .optional()
        .transform((value) => {
            if (value === undefined || value.trim() === '') return fallback;
            return value
                .split(',')
                .map((item) => item.trim())
                .filter(Boolean);
        });

const int = (fallback: number, min: number, max: number) =>
    z
        .string()
        .optional()
        .transform((value) => {
            if (value === undefined || value.trim() === '') return fallback;
            const parsed = Number(value);
            if (!Number.isFinite(parsed)) return fallback;
            return Math.min(max, Math.max(min, Math.round(parsed)));
        });

const httpsUrl = (fallback?: string) =>
    z
        .string()
        .optional()
        .transform((value, ctx) => {
            const raw = value === undefined || value.trim() === '' ? fallback : value.trim();
            if (!raw) return undefined;
            try {
                const url = new URL(raw);
                const local = ['localhost', '127.0.0.1'].includes(url.hostname);
                if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
                    ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${raw} must use https` });
                    return z.NEVER;
                }
                if (url.username || url.password) {
                    ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'URLs must not embed credentials' });
                    return z.NEVER;
                }
                return url.toString().replace(/\/$/, '');
            } catch {
                ctx.addIssue({ code: z.ZodIssueCode.custom, message: `${raw} is not a valid URL` });
                return z.NEVER;
            }
        });

const pathOnly = z
    .string()
    .optional()
    .transform((value, ctx) => {
        if (value === undefined || value.trim() === '') return undefined;
        const trimmed = value.trim();
        if (!trimmed.startsWith('/') || trimmed.startsWith('//') || /\s/.test(trimmed)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Health paths must start with a single / and contain no spaces' });
            return z.NEVER;
        }
        return trimmed;
    });

const schema = z.object({
    NODE_ENV: z.string().optional().default('development'),
    PORT: int(5099, 1, 65535),
    HOST: z.string().optional().default('0.0.0.0'),
    MONITOR_ROLE: z.enum(['all', 'api', 'worker']).optional().default('all'),
    MONITOR_INSTANCE_ID: str,
    DATABASE_URL: str,
    SQLITE_PATH: z.string().optional().default('./data/monitor.db'),
    MONITOR_SESSION_SECRET: str,
    MONITOR_ADMIN_USERNAME: str,
    MONITOR_ADMIN_PASSWORD_HASH: str,
    MONITOR_STATUS_TOKEN: str,
    MONITOR_WEB_DIST: str,
    MONITOR_TRUST_PROXY: bool(false),
    MONITOR_COOKIE_SECURE: optionalBool,
    MONITOR_PUBLIC_URL: httpsUrl(),
    MONITOR_MAX_CONCURRENCY: int(6, 1, 32),
    MONITOR_CORS_ORIGIN: str,

    MONITOR_PHONE_BASE_URL: httpsUrl('https://phone.booki.co.za'),

    MONITOR_OPENAI_API_KEY: str,
    MONITOR_OPENAI_REQUIRED_MODELS: list(['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4', 'whisper-1', 'gpt-realtime']),
    MONITOR_OPENAI_CHAT_MODELS: list(['gpt-4o-mini', 'gpt-4.1-mini', 'gpt-4']),
    MONITOR_OPENAI_TRANSCRIPTION_MODEL: z.string().optional().default('whisper-1'),
    MONITOR_OPENAI_PROJECT_ID: str,

    MONITOR_TWILIO_ACCOUNT_SID: str,
    MONITOR_TWILIO_AUTH_TOKEN: str,
    MONITOR_TWILIO_API_KEY_SID: str,
    MONITOR_TWILIO_API_KEY_SECRET: str,
    MONITOR_TWILIO_PHONE_NUMBERS: list([]),

    MONITOR_PAYFAST_MERCHANT_ID: str,
    MONITOR_PAYFAST_PASSPHRASE: str,
    MONITOR_PAYFAST_SANDBOX: bool(false),

    MONITOR_BOOKIOPS_BASE_URL: httpsUrl(),
    MONITOR_BOOKIOPS_HEALTH_PATH: pathOnly,
    MONITOR_BOOKIOPS_TOKEN: str,

    MONITOR_ALERT_SLACK_WEBHOOK_URL: httpsUrl(),
    MONITOR_ALERT_TEAMS_WEBHOOK_URL: httpsUrl(),
    MONITOR_ALERT_WEBHOOK_URL: httpsUrl(),
    MONITOR_ALERT_WEBHOOK_SECRET: str,
    MONITOR_ALERT_SMTP_HOST: str,
    MONITOR_ALERT_SMTP_PORT: int(587, 1, 65535),
    MONITOR_ALERT_SMTP_SECURE: optionalBool,
    MONITOR_ALERT_SMTP_USER: str,
    MONITOR_ALERT_SMTP_PASS: str,
    MONITOR_ALERT_EMAIL_FROM: str,
    MONITOR_ALERT_EMAIL_TO: list([]),
});

export type MonitorEnv = z.infer<typeof schema> & {
    isProduction: boolean;
    instanceId: string;
    sessionSecret: string;
    sessionSecretGenerated: boolean;
};

export function loadEnv(source: NodeJS.ProcessEnv = process.env): MonitorEnv {
    const parsed = schema.safeParse(source);
    if (!parsed.success) {
        const issues = parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ');
        throw new Error(`Invalid monitor configuration: ${issues}`);
    }
    const env = parsed.data;
    const isProduction = env.NODE_ENV === 'production';
    let sessionSecret = env.MONITOR_SESSION_SECRET;
    let sessionSecretGenerated = false;
    if (!sessionSecret || sessionSecret.length < 32) {
        if (isProduction) {
            throw new Error('MONITOR_SESSION_SECRET must be set to at least 32 characters in production');
        }
        sessionSecret = crypto.randomBytes(48).toString('hex');
        sessionSecretGenerated = true;
    }
    return {
        ...env,
        isProduction,
        instanceId: env.MONITOR_INSTANCE_ID || `${os.hostname()}-${process.pid}`,
        sessionSecret,
        sessionSecretGenerated,
    };
}
