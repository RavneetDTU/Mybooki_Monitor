import type { Response } from 'express';
import type { Db } from '../db/index.js';
import { logger } from '../lib/logger.js';
import type { Queries } from '../engine/queries.js';

/**
 * Server-sent events. One DB poller per API process turns new rows into events, so it works whether the
 * scheduler runs in this process or in a separate worker.
 */
export class EventHub {
    private readonly clients = new Set<Response>();
    private timer: NodeJS.Timeout | null = null;
    private lastResultId = 0;
    private incidentSignature = '';
    private lastHeartbeat = 0;
    private polling = false;

    constructor(private readonly db: Db, private readonly queries: Queries, private readonly pollMs = 2000) {}

    async start() {
        const last = await this.db.selectFrom('check_results').select('id').orderBy('id', 'desc').limit(1).executeTakeFirst();
        this.lastResultId = last?.id ?? 0;
        this.incidentSignature = await this.incidentSig();
        this.timer = setInterval(() => void this.poll(), this.pollMs);
    }

    stop() {
        if (this.timer) clearInterval(this.timer);
        for (const client of this.clients) client.end();
        this.clients.clear();
    }

    get clientCount() {
        return this.clients.size;
    }

    add(res: Response) {
        if (this.clients.size >= 100) {
            res.status(503).json({ error: 'Too many live connections' });
            return;
        }
        res.status(200).set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();
        res.write('retry: 5000\n\n');
        this.clients.add(res);
        res.on('close', () => this.clients.delete(res));
        this.send(res, 'hello', { at: Date.now() });
    }

    private send(res: Response, event: string, data: unknown) {
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }

    private broadcast(event: string, data: unknown) {
        for (const client of this.clients) this.send(client, event, data);
    }

    private async incidentSig() {
        const row = await this.db
            .selectFrom('incidents')
            .select((eb) => [eb.fn.max('id').as('max_id'), eb.fn.max('resolved_at').as('max_resolved'), eb.fn.max('acknowledged_at').as('max_ack'), eb.fn.max('escalated_at').as('max_esc')])
            .executeTakeFirst();
        return JSON.stringify(row ?? {});
    }

    async poll() {
        if (this.polling || this.clients.size === 0) return;
        this.polling = true;
        try {
            const rows = await this.db
                .selectFrom('check_results')
                .select(['id', 'check_id', 'service_id', 'status', 'started_at', 'latency_ms'])
                .where('id', '>', this.lastResultId)
                .orderBy('id')
                .limit(200)
                .execute();
            if (rows.length) {
                this.lastResultId = rows[rows.length - 1].id;
                this.broadcast('results', rows.map((r) => ({ id: r.id, checkId: r.check_id, serviceId: r.service_id, status: r.status, startedAt: r.started_at, latencyMs: r.latency_ms })));
            }
            const signature = await this.incidentSig();
            if (signature !== this.incidentSignature) {
                this.incidentSignature = signature;
                this.broadcast('incidents', { at: Date.now() });
            }
            if (Date.now() - this.lastHeartbeat > 15_000) {
                this.lastHeartbeat = Date.now();
                this.broadcast('heartbeat', { at: Date.now(), scheduler: await this.queries.scheduler() });
            }
        } catch (error) {
            logger.warn('event poll failed', { error: error instanceof Error ? error.message : String(error) });
        } finally {
            this.polling = false;
        }
    }
}
