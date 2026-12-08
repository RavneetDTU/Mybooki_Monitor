import dotenv from 'dotenv';
import type { Server } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from './config/env.js';
import { logger } from './lib/logger.js';
import { buildRuntime } from './main.js';

const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
dotenv.config({ path: [path.join(serverDir, '.env'), path.join(serverDir, '..', '.env')], quiet: true });

async function start() {
    const env = loadEnv();
    if (env.sessionSecretGenerated) logger.warn('MONITOR_SESSION_SECRET not set; using a random secret (sessions reset on restart)');
    if (!env.MONITOR_ADMIN_USERNAME || !env.MONITOR_ADMIN_PASSWORD_HASH) logger.warn('Admin login not configured; the dashboard will refuse sign-in until it is');

    const runtime = await buildRuntime(env);
    let server: Server | null = null;

    if (runtime.app) {
        await runtime.events!.start();
        server = runtime.app.listen(env.PORT, env.HOST, () => logger.info('monitor API listening', { host: env.HOST, port: env.PORT, role: env.MONITOR_ROLE }));
        server.requestTimeout = 30_000;
        server.headersTimeout = 35_000;
    }
    runtime.scheduler?.start();

    let stopping = false;
    const shutdown = async (signal: string) => {
        if (stopping) return;
        stopping = true;
        logger.info('shutting down', { signal });
        const force = setTimeout(() => process.exit(1), 15_000);
        force.unref();
        server?.close();
        server?.closeAllConnections?.();
        await runtime.close();
        process.exit(0);
    };
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('unhandledRejection', (error) => logger.error('unhandled rejection', { error: String(error) }));
}

start().catch((error) => {
    logger.error('monitor failed to start', { error: error instanceof Error ? error.message : String(error) });
    process.exit(1);
});
