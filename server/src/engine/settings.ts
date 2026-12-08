import { z } from 'zod';
import type { Db } from '../db/index.js';

const criticality = z.enum(['P0', 'P1', 'P2', 'P3']);

export const settingsSchema = z.object({
    incidents: z.object({
        failureThreshold: z.number().int().min(1).max(20).default(2),
        recoveryThreshold: z.number().int().min(1).max(20).default(1),
        degradedOpensIncident: z.boolean().default(false),
        escalationMinutes: z.number().int().min(5).max(1440).default(30),
        flapCooldownMinutes: z.number().int().min(0).max(240).default(10),
        alertMinCriticality: criticality.default('P2'),
    }).default({}),
    alerts: z.object({
        slack: z.boolean().default(true),
        teams: z.boolean().default(true),
        email: z.boolean().default(true),
        webhook: z.boolean().default(true),
        sendRecovery: z.boolean().default(true),
        sendEscalation: z.boolean().default(true),
    }).default({}),
    retention: z.object({
        rawDays: z.number().int().min(1).max(90).default(7),
        rollupDays: z.number().int().min(7).max(400).default(90),
    }).default({}),
    monitoring: z.object({
        paused: z.boolean().default(false),
    }).default({}),
});

export type MonitorSettings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: MonitorSettings = settingsSchema.parse({});

const KEY = 'monitor';

export class SettingsStore {
    private cache: { value: MonitorSettings; at: number } | null = null;

    constructor(private readonly db: Db, private readonly ttlMs = 5000) {}

    async get(): Promise<MonitorSettings> {
        if (this.cache && Date.now() - this.cache.at < this.ttlMs) return this.cache.value;
        const row = await this.db.selectFrom('settings').select('value_json').where('key', '=', KEY).executeTakeFirst();
        let value = DEFAULT_SETTINGS;
        if (row) {
            const parsed = settingsSchema.safeParse(JSON.parse(row.value_json));
            if (parsed.success) value = parsed.data;
        }
        this.cache = { value, at: Date.now() };
        return value;
    }

    async update(patch: unknown): Promise<MonitorSettings> {
        const current = await this.get();
        const merged = settingsSchema.parse(deepMerge(current, patch));
        const now = Date.now();
        await this.db
            .insertInto('settings')
            .values({ key: KEY, value_json: JSON.stringify(merged), updated_at: now })
            .onConflict((oc) => oc.column('key').doUpdateSet({ value_json: JSON.stringify(merged), updated_at: now }))
            .execute();
        this.cache = { value: merged, at: now };
        return merged;
    }

    invalidate() {
        this.cache = null;
    }
}

function deepMerge(base: unknown, patch: unknown): unknown {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) return patch === undefined ? base : patch;
    const result: Record<string, unknown> = { ...(base as Record<string, unknown>) };
    for (const [key, value] of Object.entries(patch as Record<string, unknown>)) {
        if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
        result[key] = value && typeof value === 'object' && !Array.isArray(value) ? deepMerge(result[key], value) : value;
    }
    return result;
}

export const CRITICALITY_RANK: Record<string, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
