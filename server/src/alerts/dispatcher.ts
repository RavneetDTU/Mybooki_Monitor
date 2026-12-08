import type { Db } from '../db/index.js';
import type { SettingsStore } from '../engine/settings.js';
import { logger } from '../lib/logger.js';
import { redact } from '../lib/redact.js';
import type { AlertChannel, AlertMessage, ChannelId } from './channels.js';

export interface DispatchResult {
    channel: ChannelId;
    status: 'sent' | 'failed' | 'skipped';
    detail?: string;
}

export class AlertDispatcher {
    private readonly pending = new Set<Promise<unknown>>();

    constructor(
        private readonly db: Db,
        private readonly channels: AlertChannel[],
        private readonly settings: SettingsStore,
        private readonly now: () => number = Date.now,
    ) {}

    describe() {
        return this.channels.map((channel) => ({ id: channel.id, label: channel.label, configured: channel.configured, missing: channel.missing }));
    }

    /** Fire-and-forget: never blocks the scheduler. Every attempt is recorded in the alerts table. */
    dispatch(message: AlertMessage, only?: ChannelId) {
        const task = this.send(message, only).catch((error) => logger.error('alert dispatch failed', { error: String(error) }));
        this.pending.add(task);
        task.finally(() => this.pending.delete(task));
        return task;
    }

    async send(message: AlertMessage, only?: ChannelId): Promise<DispatchResult[]> {
        const settings = await this.settings.get();
        const results: DispatchResult[] = [];
        for (const channel of this.channels) {
            if (only && channel.id !== only) continue;
            let result: DispatchResult;
            if (!channel.configured) {
                result = { channel: channel.id, status: 'skipped', detail: `Not configured (${channel.missing.join(', ')})` };
                if (!only) {
                    results.push(result);
                    continue;
                }
            } else if (!settings.alerts[channel.id] && message.kind !== 'test') {
                result = { channel: channel.id, status: 'skipped', detail: 'Disabled in settings' };
            } else {
                const controller = new AbortController();
                const timer = setTimeout(() => controller.abort(), 10000);
                try {
                    await channel.send(message, controller.signal);
                    result = { channel: channel.id, status: 'sent' };
                } catch (error) {
                    result = { channel: channel.id, status: 'failed', detail: redact(error instanceof Error ? error.message : String(error), 300) };
                    logger.warn('alert channel failed', { channel: channel.id, detail: result.detail });
                } finally {
                    clearTimeout(timer);
                }
            }
            results.push(result);
            await this.record(message, result);
        }
        return results;
    }

    async recordSkipped(message: AlertMessage, detail: string) {
        await this.record(message, { channel: 'webhook', status: 'skipped', detail }, 'all');
    }

    private async record(message: AlertMessage, result: DispatchResult, channelOverride?: string) {
        await this.db
            .insertInto('alerts')
            .values({
                incident_id: message.incidentId,
                channel: channelOverride ?? result.channel,
                kind: message.kind,
                status: result.status,
                detail: result.detail ?? null,
                created_at: this.now(),
            })
            .execute();
    }

    async flush() {
        await Promise.allSettled([...this.pending]);
    }
}
