import fs from 'node:fs';
import path from 'node:path';
import { ALL_CHECKS } from '../checks/index.js';
import { loadEnv } from '../config/env.js';
import { API_INVENTORY, PROPOSED_HEALTH_CHECKS } from '../registry/apis.js';
import { FEATURES } from '../registry/features.js';
import { SERVICES } from '../registry/services.js';

const outDir = path.resolve(process.argv[2] ?? path.join(process.cwd(), '..', 'docs'));
const bareEnv = loadEnv({ NODE_ENV: 'development' });

const STRATEGY: Record<string, string> = {
    direct: 'Direct automated check',
    indirect: 'Indirect dependency check',
    synthetic: 'Controlled synthetic test',
    passive: 'Passive monitoring',
    manual: 'Manual test required',
    not_configured: 'Not configured',
    not_implemented: 'Not implemented',
};

const cell = (value: unknown) => String(value ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const row = (values: unknown[]) => `| ${values.map(cell).join(' | ')} |`;
const table = (headers: string[], rows: unknown[][]) =>
    [row(headers), `| ${headers.map(() => '---').join(' | ')} |`, ...rows.map(row)].join('\n');
const interval = (sec: number) => (sec % 3600 === 0 ? `${sec / 3600} h` : sec % 60 === 0 ? `${sec / 60} min` : `${sec} s`);
const serviceName = (id: string) => SERVICES.find((s) => s.id === id)?.name ?? id;
const header = (title: string) => `# ${title}\n\n> Generated from the code registry by \`npm run docs\`. Do not edit by hand.\n`;

function servicesDoc() {
    const parts = [header('Service registry')];
    for (const category of ['internal', 'external'] as const) {
        parts.push(`## ${category === 'internal' ? 'Internal MyBooki services' : 'External providers'}\n`);
        for (const service of SERVICES.filter((s) => s.category === category)) {
            const checks = ALL_CHECKS.filter((c) => c.serviceId === service.id);
            parts.push(
                `### ${service.name} (\`${service.id}\`) — ${service.criticality}\n`,
                `${service.description}\n`,
                `- **Provider / group:** ${service.provider} / ${service.group}`,
                `- **If it fails:** ${service.impact}`,
                `- **Used in:** ${service.sources.map((s) => `\`${s}\``).join(', ')}`,
                `- **Checks:** ${checks.length ? checks.map((c) => `\`${c.id}\``).join(', ') : 'none (passive or manual only)'}\n`,
            );
        }
    }
    parts.push('## Business features\n');
    parts.push(
        table(
            ['Feature', 'Requires', 'Degraded by', 'Evidence'],
            FEATURES.map((f) => [f.name, f.requires.map(serviceName).join(', '), f.supports.map(serviceName).join(', '), f.evidence]),
        ),
    );
    return parts.join('\n') + '\n';
}

const activeCheckIds = new Set(ALL_CHECKS.map((check) => check.id));
const monitoredApis = API_INVENTORY.filter((api) => api.checkIds.some((id) => activeCheckIds.has(id)));
const monitoredProposals = PROPOSED_HEALTH_CHECKS.filter((proposed) => proposed.checkIds.some((id) => activeCheckIds.has(id))).map((proposed) => ({
    ...proposed,
    checkIds: proposed.checkIds.filter((id) => activeCheckIds.has(id)),
}));

function checksDoc() {
    const parts = [header('Health checks')];
    const byInterval = [...ALL_CHECKS].sort((a, b) => a.defaultIntervalSec - b.defaultIntervalSec || a.id.localeCompare(b.id));
    parts.push(
        '## Summary\n',
        table(
            ['Check', 'Service', 'Kind', 'Strategy', 'Interval (min)', 'Timeout', 'Retries', 'Cost', 'Side effects', 'Default', 'Needs'],
            byInterval.map((c) => {
                const missing = c.missingConfig(bareEnv);
                return [
                    `\`${c.id}\``,
                    serviceName(c.serviceId),
                    c.kind,
                    STRATEGY[c.strategy],
                    `${interval(c.defaultIntervalSec)} (${interval(c.minIntervalSec)})`,
                    `${c.defaultTimeoutMs / 1000} s`,
                    c.retry.attempts,
                    c.cost,
                    c.sideEffects,
                    c.defaultEnabled === false ? 'opt-in' : 'on',
                    missing.length ? missing.join(', ') : '— (runs with defaults)',
                ];
            }),
        ),
        '\n## Details\n',
    );
    for (const c of ALL_CHECKS) {
        parts.push(
            `### \`${c.id}\` — ${c.name}\n`,
            `${c.description}\n`,
            `- **Request:** \`${c.method} ${c.endpoint}\``,
            `- **Auth:** ${c.auth}`,
            `- **Expected:** ${c.expected}`,
            `- **Proves:** ${c.coverage.join(', ')}`,
            `- **Latency threshold:** ${c.latencyThresholdMs} ms (above it the check reports degraded)`,
            `- **Cost:** ${c.costNote}`,
            ...(c.sideEffectNote ? [`- **Side effects:** ${c.sideEffectNote}`] : []),
            ...c.limitations.map((l) => `- **Limitation:** ${l}`),
            '',
        );
    }
    parts.push(
        '## Proposed MyBooki health endpoints (H01–H13)\n',
        'These are endpoints the inventory recommends MyBooki add. Until they exist, the listed checks cover the same ground from outside.\n',
        table(['Id', 'Proposal', 'Covered today by', 'Note'], monitoredProposals.map((p) => [p.id, p.description, p.checkIds.join(', ') || '—', p.note])),
    );
    return parts.join('\n') + '\n';
}

function inventoryDoc() {
    const parts = [header('API inventory')];
    const counts = new Map<string, number>();
    for (const api of monitoredApis) counts.set(api.strategy, (counts.get(api.strategy) ?? 0) + 1);
    parts.push(
        `${monitoredApis.length} APIs covered by the monitored services. Phone-server routes are represented by the single phone.booki.co.za check.\n`,
        table(['Strategy', 'APIs'], Object.keys(STRATEGY).map((s) => [STRATEGY[s], counts.get(s) ?? 0])),
        '',
    );
    const categories = [...new Set(monitoredApis.map((a) => `${a.origin}::${a.category}`))];
    for (const key of categories) {
        const [origin, category] = key.split('::');
        parts.push(
            `## ${category} (${origin})\n`,
            table(
                ['Id', 'Method', 'Endpoint', 'Purpose', 'Crit.', 'Strategy', 'Why', 'Checks', 'Source'],
                monitoredApis.filter((a) => a.origin === origin && a.category === category).map((a) => [
                    a.id,
                    a.method,
                    `\`${a.endpoint}\``,
                    a.purpose,
                    a.criticality,
                    STRATEGY[a.strategy],
                    a.reason,
                    a.checkIds.join(', ') || '—',
                    a.source,
                ]),
            ),
            '',
        );
    }
    return parts.join('\n') + '\n';
}

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'SERVICE_REGISTRY.md'), servicesDoc());
fs.writeFileSync(path.join(outDir, 'HEALTH_CHECKS.md'), checksDoc());
fs.writeFileSync(path.join(outDir, 'API_INVENTORY.md'), inventoryDoc());
console.log(`Wrote SERVICE_REGISTRY.md, HEALTH_CHECKS.md, API_INVENTORY.md to ${outDir}`);
