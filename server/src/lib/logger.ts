import { redact } from './redact.js';

type Level = 'debug' | 'info' | 'warn' | 'error';
const order: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

function write(level: Level, message: string, meta?: Record<string, unknown>) {
    const threshold = order[(process.env.LOG_LEVEL as Level) || 'info'] ?? 20;
    if (order[level] < threshold) return;
    const line: Record<string, unknown> = {
        at: new Date().toISOString(),
        level,
        msg: redact(message, 2000),
    };
    if (meta) line.meta = redact(meta, 2000);
    const out = JSON.stringify(line);
    if (level === 'error' || level === 'warn') process.stderr.write(`${out}\n`);
    else process.stdout.write(`${out}\n`);
}

export const logger = {
    debug: (message: string, meta?: Record<string, unknown>) => write('debug', message, meta),
    info: (message: string, meta?: Record<string, unknown>) => write('info', message, meta),
    warn: (message: string, meta?: Record<string, unknown>) => write('warn', message, meta),
    error: (message: string, meta?: Record<string, unknown>) => write('error', message, meta),
};
