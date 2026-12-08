import type { AlertDispatcher } from '../alerts/dispatcher.js';
import type { AlertMessage } from '../alerts/channels.js';
import type { CheckDefinition, Status } from '../checks/types.js';
import type { Db } from '../db/index.js';
import type { IncidentsTable } from '../db/schema.js';
import type { ServiceDefinition } from '../registry/services.js';
import { logger } from '../lib/logger.js';
import { CRITICALITY_RANK, type MonitorSettings, type SettingsStore } from './settings.js';

type IncidentRow = Omit<IncidentsTable, 'id'> & { id: number };

export function isFailure(status: string, settings: MonitorSettings) {
    return status === 'down' || status === 'auth_failed' || (status === 'degraded' && settings.incidents.degradedOpensIncident);
}

export interface IncidentInput {
    check: CheckDefinition;
    service: ServiceDefinition | undefined;
    status: Status;
    message: string;
    at: number;
    consecutiveFailures: number;
    consecutiveSuccesses: number;
}

export class IncidentManager {
    constructor(
        private readonly db: Db,
        private readonly settings: SettingsStore,
        private readonly alerts: AlertDispatcher,
        private readonly publicUrl: string | undefined,
        private readonly now: () => number = Date.now,
    ) {}

    private link(serviceId: string) {
        return this.publicUrl ? `${this.publicUrl.replace(/\/$/, '')}/services/${encodeURIComponent(serviceId)}` : null;
    }

    private message(kind: AlertMessage['kind'], incident: IncidentRow, check: CheckDefinition, service: ServiceDefinition | undefined): AlertMessage {
        return {
            kind,
            incidentId: incident.id,
            serviceId: incident.service_id,
            serviceName: service?.name ?? incident.service_id,
            checkId: check.id,
            checkName: check.name,
            criticality: incident.severity,
            status: kind === 'resolved' ? 'operational' : incident.last_status,
            message: incident.last_message,
            openedAt: incident.opened_at,
            resolvedAt: incident.resolved_at,
            link: this.link(incident.service_id),
        };
    }

    private alertable(severity: string, settings: MonitorSettings) {
        return (CRITICALITY_RANK[severity] ?? 3) <= (CRITICALITY_RANK[settings.incidents.alertMinCriticality] ?? 2);
    }

    async openIncident(checkId: string) {
        return (await this.db.selectFrom('incidents').selectAll().where('check_id', '=', checkId).where('status', '=', 'open').orderBy('id', 'desc').executeTakeFirst()) as IncidentRow | undefined;
    }

    /** Applies a new check result. One open incident per check is the deduplication key. */
    async onResult(input: IncidentInput): Promise<{ opened?: number; resolved?: number; updated?: number }> {
        const settings = await this.settings.get();
        const failing = isFailure(input.status, settings);
        const open = await this.openIncident(input.check.id);
        const severity = input.service?.criticality ?? 'P2';

        if (failing) {
            if (open) {
                await this.db
                    .updateTable('incidents')
                    .set({ last_failure_at: input.at, failure_count: open.failure_count + 1, last_status: input.status, last_message: input.message })
                    .where('id', '=', open.id)
                    .execute();
                return { updated: open.id };
            }
            if (input.consecutiveFailures < settings.incidents.failureThreshold) return {};

            const cooldownStart = input.at - settings.incidents.flapCooldownMinutes * 60000;
            const recent = await this.db
                .selectFrom('incidents')
                .select(['id', 'resolved_at'])
                .where('check_id', '=', input.check.id)
                .where('status', '=', 'resolved')
                .where('resolved_at', '>=', cooldownStart)
                .executeTakeFirst();
            const suppressed = Boolean(recent) || !this.alertable(severity, settings);

            const inserted = await this.db
                .insertInto('incidents')
                .values({
                    check_id: input.check.id,
                    service_id: input.check.serviceId,
                    status: 'open',
                    severity,
                    title: `${input.service?.name ?? input.check.serviceId}: ${input.check.name} is ${input.status.replace('_', ' ')}`,
                    opened_at: input.at,
                    resolved_at: null,
                    last_failure_at: input.at,
                    failure_count: input.consecutiveFailures,
                    last_status: input.status,
                    last_message: input.message,
                    escalated_at: null,
                    acknowledged_at: null,
                    acknowledged_by: null,
                    opened_alert_suppressed: suppressed ? 1 : 0,
                })
                .returning('id')
                .executeTakeFirstOrThrow();
            const incident = (await this.db.selectFrom('incidents').selectAll().where('id', '=', inserted.id).executeTakeFirstOrThrow()) as IncidentRow;
            logger.info('incident opened', { incident: incident.id, check: input.check.id, status: input.status });
            const message = this.message('opened', incident, input.check, input.service);
            if (!suppressed) this.alerts.dispatch(message);
            else await this.alerts.recordSkipped(message, recent ? 'Suppressed: check recovered recently (flapping cooldown)' : `Suppressed: ${severity} is below the alert threshold`);
            return { opened: incident.id };
        }

        const recovered = input.status === 'operational' || (input.status === 'degraded' && !settings.incidents.degradedOpensIncident);
        if (open && recovered && input.consecutiveSuccesses >= settings.incidents.recoveryThreshold) {
            await this.resolve(open, input.at, input.check, input.service, settings);
            return { resolved: open.id };
        }
        return {};
    }

    private async resolve(open: IncidentRow, at: number, check: CheckDefinition, service: ServiceDefinition | undefined, settings: MonitorSettings, note?: string) {
        await this.db.updateTable('incidents').set({ status: 'resolved', resolved_at: at, ...(note ? { last_message: note } : {}) }).where('id', '=', open.id).execute();
        logger.info('incident resolved', { incident: open.id, check: check.id });
        if (!open.opened_alert_suppressed && settings.alerts.sendRecovery) {
            this.alerts.dispatch(this.message('resolved', { ...open, status: 'resolved', resolved_at: at, last_message: note ?? 'Check is passing again' }, check, service));
        }
    }

    /** Closes incidents for checks that stopped executing (disabled or credentials removed) so nothing stays open forever. */
    async closeForInactive(check: CheckDefinition, service: ServiceDefinition | undefined, reason: string) {
        const open = await this.openIncident(check.id);
        if (!open) return;
        const settings = await this.settings.get();
        await this.resolve(open, this.now(), check, service, { ...settings, alerts: { ...settings.alerts, sendRecovery: false } }, `Monitoring stopped: ${reason}`);
    }

    async escalate(lookup: (checkId: string) => { check?: CheckDefinition; service?: ServiceDefinition }) {
        const settings = await this.settings.get();
        const threshold = this.now() - settings.incidents.escalationMinutes * 60000;
        const due = (await this.db
            .selectFrom('incidents')
            .selectAll()
            .where('status', '=', 'open')
            .where('escalated_at', 'is', null)
            .where('acknowledged_at', 'is', null)
            .where('opened_at', '<=', threshold)
            .execute()) as IncidentRow[];
        for (const incident of due) {
            await this.db.updateTable('incidents').set({ escalated_at: this.now() }).where('id', '=', incident.id).where('escalated_at', 'is', null).execute();
            const { check, service } = lookup(incident.check_id);
            if (!check || incident.opened_alert_suppressed || !settings.alerts.sendEscalation) continue;
            this.alerts.dispatch(this.message('escalated', incident, check, service));
        }
        return due.length;
    }
}
