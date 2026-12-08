import crypto from 'node:crypto';
import nodemailer from 'nodemailer';
import type { MonitorEnv } from '../config/env.js';

export type ChannelId = 'slack' | 'teams' | 'email' | 'webhook';
export type AlertKind = 'opened' | 'resolved' | 'escalated' | 'test';

export interface AlertMessage {
    kind: AlertKind;
    incidentId: number | null;
    serviceId: string;
    serviceName: string;
    checkId: string;
    checkName: string;
    criticality: string;
    status: string;
    message: string;
    openedAt: number | null;
    resolvedAt: number | null;
    link: string | null;
}

export interface AlertChannel {
    id: ChannelId;
    label: string;
    configured: boolean;
    missing: string[];
    send: (message: AlertMessage, signal: AbortSignal) => Promise<void>;
}

type Fetch = typeof fetch;

const KIND_LABEL: Record<AlertKind, string> = {
    opened: 'INCIDENT OPENED',
    resolved: 'RESOLVED',
    escalated: 'ESCALATED: still failing',
    test: 'TEST ALERT',
};

export function summary(message: AlertMessage) {
    return `[MyBooki Monitor] ${KIND_LABEL[message.kind]} · ${message.criticality} · ${message.serviceName} / ${message.checkName}`;
}

function durationText(message: AlertMessage) {
    if (!message.openedAt) return '';
    const end = message.resolvedAt ?? Date.now();
    const minutes = Math.max(0, Math.round((end - message.openedAt) / 60000));
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export function bodyLines(message: AlertMessage) {
    return [
        `Status: ${message.status}`,
        `Detail: ${message.message}`,
        message.openedAt ? `Opened: ${new Date(message.openedAt).toISOString()}` : '',
        message.resolvedAt ? `Resolved: ${new Date(message.resolvedAt).toISOString()}` : '',
        durationText(message) ? `Duration: ${durationText(message)}` : '',
        message.link ? `Details: ${message.link}` : '',
    ].filter(Boolean);
}

async function postJson(fetchImpl: Fetch, url: string, payload: unknown, signal: AbortSignal, headers: Record<string, string> = {}) {
    const body = JSON.stringify(payload);
    const res = await fetchImpl(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'User-Agent': 'MyBookiMonitor/1.0', ...headers }, body, signal, redirect: 'error' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    await res.body?.cancel().catch(() => undefined);
}

export function buildChannels(env: MonitorEnv, fetchImpl: Fetch = fetch): AlertChannel[] {
    const emailMissing = [
        !env.MONITOR_ALERT_SMTP_HOST && 'MONITOR_ALERT_SMTP_HOST',
        !env.MONITOR_ALERT_EMAIL_FROM && 'MONITOR_ALERT_EMAIL_FROM',
        env.MONITOR_ALERT_EMAIL_TO.length === 0 && 'MONITOR_ALERT_EMAIL_TO',
    ].filter(Boolean) as string[];

    return [
        {
            id: 'slack',
            label: 'Slack',
            configured: Boolean(env.MONITOR_ALERT_SLACK_WEBHOOK_URL),
            missing: env.MONITOR_ALERT_SLACK_WEBHOOK_URL ? [] : ['MONITOR_ALERT_SLACK_WEBHOOK_URL'],
            send: (message, signal) =>
                postJson(fetchImpl, env.MONITOR_ALERT_SLACK_WEBHOOK_URL!, {
                    text: summary(message),
                    blocks: [
                        { type: 'section', text: { type: 'mrkdwn', text: `*${summary(message)}*` } },
                        { type: 'section', text: { type: 'mrkdwn', text: bodyLines(message).join('\n') } },
                    ],
                }, signal),
        },
        {
            id: 'teams',
            label: 'Microsoft Teams',
            configured: Boolean(env.MONITOR_ALERT_TEAMS_WEBHOOK_URL),
            missing: env.MONITOR_ALERT_TEAMS_WEBHOOK_URL ? [] : ['MONITOR_ALERT_TEAMS_WEBHOOK_URL'],
            send: (message, signal) =>
                postJson(fetchImpl, env.MONITOR_ALERT_TEAMS_WEBHOOK_URL!, {
                    type: 'message',
                    attachments: [
                        {
                            contentType: 'application/vnd.microsoft.card.adaptive',
                            content: {
                                $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
                                type: 'AdaptiveCard',
                                version: '1.4',
                                body: [
                                    { type: 'TextBlock', text: summary(message), weight: 'Bolder', wrap: true },
                                    ...bodyLines(message).map((line) => ({ type: 'TextBlock', text: line, wrap: true, spacing: 'Small' })),
                                ],
                            },
                        },
                    ],
                }, signal),
        },
        {
            id: 'email',
            label: 'Email',
            configured: emailMissing.length === 0,
            missing: emailMissing,
            send: async (message) => {
                const transporter = nodemailer.createTransport({
                    host: env.MONITOR_ALERT_SMTP_HOST,
                    port: env.MONITOR_ALERT_SMTP_PORT,
                    secure: env.MONITOR_ALERT_SMTP_SECURE ?? env.MONITOR_ALERT_SMTP_PORT === 465,
                    auth: env.MONITOR_ALERT_SMTP_USER ? { user: env.MONITOR_ALERT_SMTP_USER, pass: env.MONITOR_ALERT_SMTP_PASS } : undefined,
                    connectionTimeout: 10000,
                    greetingTimeout: 10000,
                    socketTimeout: 15000,
                });
                try {
                    await transporter.sendMail({
                        from: env.MONITOR_ALERT_EMAIL_FROM,
                        to: env.MONITOR_ALERT_EMAIL_TO,
                        subject: summary(message),
                        text: bodyLines(message).join('\n'),
                    });
                } finally {
                    transporter.close();
                }
            },
        },
        {
            id: 'webhook',
            label: 'Generic webhook',
            configured: Boolean(env.MONITOR_ALERT_WEBHOOK_URL),
            missing: env.MONITOR_ALERT_WEBHOOK_URL ? [] : ['MONITOR_ALERT_WEBHOOK_URL'],
            send: (message, signal) => {
                const payload = { source: 'mybooki-monitor', version: 1, sentAt: new Date().toISOString(), ...message, summary: summary(message) };
                const headers: Record<string, string> = {};
                if (env.MONITOR_ALERT_WEBHOOK_SECRET) {
                    const timestamp = String(Math.floor(Date.now() / 1000));
                    const signature = crypto.createHmac('sha256', env.MONITOR_ALERT_WEBHOOK_SECRET).update(`${timestamp}.${JSON.stringify(payload)}`).digest('hex');
                    headers['X-Monitor-Timestamp'] = timestamp;
                    headers['X-Monitor-Signature'] = `sha256=${signature}`;
                }
                return postJson(fetchImpl, env.MONITOR_ALERT_WEBHOOK_URL!, payload, signal, headers);
            },
        },
    ];
}
