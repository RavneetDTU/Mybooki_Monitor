import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Loader2, Play, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { SeriesCharts } from '../components/SeriesChart';
import { Button, Card, CriticalityPill, Empty, ErrorNote, Loading, PageHeader, Pill, Segmented, StatusBadge } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { dateTime, interval, ms, percent, relativeTime, STRATEGY_LABEL } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { ApiEntry, CheckView, Incident, RangeKey, ResultRow, ServiceSummary } from '../lib/types';

type Detail = ServiceSummary & {
    uptime: Record<RangeKey, number | null>;
    checks: CheckView[];
    apis: ApiEntry[];
    recentResults: ResultRow[];
    incidents: Incident[];
};

const RANGES: Array<{ value: RangeKey; label: string }> = [
    { value: '1h', label: '1 h' },
    { value: '24h', label: '24 h' },
    { value: '7d', label: '7 d' },
    { value: '30d', label: '30 d' },
];

function RunNow({ check }: { check: CheckView }) {
    const queryClient = useQueryClient();
    const [note, setNote] = useState<string | null>(null);
    const mutation = useMutation({
        mutationFn: () => api(`/api/checks/${check.id}/run`, { method: 'POST' }),
        onSuccess: () => {
            setNote('Queued. The result appears here within a few seconds.');
            window.setTimeout(() => void queryClient.invalidateQueries({ queryKey: ['service', check.serviceId] }), 4000);
        },
        onError: (error) => setNote(error instanceof ApiError ? error.message : 'Could not queue the check'),
    });
    const ready = check.configStatus === 'ready';
    return (
        <div className="flex flex-col items-end gap-1">
            <Button variant="secondary" onClick={() => mutation.mutate()} disabled={!ready || mutation.isPending || check.running} title={ready ? 'Run this check now' : check.configDetail ?? 'Not active'}>
                {mutation.isPending || check.running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Play className="h-3.5 w-3.5" />}
                Run Check Now
            </Button>
            {note && <span className="max-w-60 text-right text-[11px] text-slate-500">{note}</span>}
        </div>
    );
}

function CheckPanel({ check, latest }: { check: CheckView; latest?: ResultRow }) {
    return (
        <div className="rounded-lg border border-slate-200 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-medium text-slate-900">{check.name}</h3>
                        <StatusBadge status={check.status} />
                        <Pill tone="violet">{STRATEGY_LABEL[check.strategy] ?? check.strategy}</Pill>
                        {check.cost !== 'free' && <Pill tone="amber">Metered</Pill>}
                        {check.sideEffects !== 'none' && <Pill tone="red">{check.sideEffects === 'creates_test_data' ? 'Creates test data' : 'Leaves log entry'}</Pill>}
                    </div>
                    <p className="mt-1 text-sm text-slate-600">{check.description}</p>
                    {check.message && <p className={`mt-2 text-sm ${check.status === 'operational' ? 'text-slate-700' : 'font-medium text-slate-800'}`}>{check.message}</p>}
                </div>
                <RunNow check={check} />
            </div>

            <dl className="mt-4 grid gap-x-6 gap-y-2 text-xs sm:grid-cols-2 lg:grid-cols-4">
                <div>
                    <dt className="text-slate-500">Request</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-800">
                        {check.method} {check.endpoint}
                    </dd>
                </div>
                <div>
                    <dt className="text-slate-500">Authentication</dt>
                    <dd className="mt-0.5 break-all font-mono text-[11px] text-slate-800">{check.auth}</dd>
                </div>
                <div>
                    <dt className="text-slate-500">Expected</dt>
                    <dd className="mt-0.5 text-slate-800">{check.expected}</dd>
                </div>
                <div>
                    <dt className="text-slate-500">Schedule</dt>
                    <dd className="mt-0.5 text-slate-800">
                        every {interval(check.intervalSec)} · timeout {ms(check.timeoutMs)} · slow above {ms(check.latencyThresholdMs)}
                        {check.overridden && <span className="ml-1 text-amber-700">(overridden)</span>}
                    </dd>
                </div>
                <div>
                    <dt className="text-slate-500">Last checked</dt>
                    <dd className="mt-0.5 text-slate-800" title={dateTime(check.lastCheckedAt)}>
                        {relativeTime(check.lastCheckedAt)}
                    </dd>
                </div>
                <div>
                    <dt className="text-slate-500">Next run</dt>
                    <dd className="mt-0.5 text-slate-800">{check.configStatus === 'ready' ? relativeTime(check.nextRunAt) : '—'}</dd>
                </div>
                <div>
                    <dt className="text-slate-500">Last result</dt>
                    <dd className="tabular mt-0.5 text-slate-800">
                        {ms(check.latencyMs)}
                        {check.httpStatus ? ` · HTTP ${check.httpStatus}` : ''}
                        {check.errorCategory ? ` · ${check.errorCategory}` : ''}
                    </dd>
                </div>
                <div>
                    <dt className="text-slate-500">Last success / failure</dt>
                    <dd className="mt-0.5 text-slate-800">
                        {relativeTime(check.lastSuccessAt)} / {relativeTime(check.lastFailureAt)}
                    </dd>
                </div>
            </dl>

            {check.missing.length > 0 && (
                <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-600">
                    <span className="font-medium">Configuration required:</span> {check.missing.join(', ')}
                </div>
            )}

            {latest && latest.validations.length > 0 && (
                <div className="mt-3 flex flex-wrap gap-1.5">
                    {latest.validations.map((v) => (
                        <span key={v.name} className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] ${v.passed ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'}`} title={v.detail}>
                            {v.passed ? <CheckCircle2 className="h-3 w-3" /> : <XCircle className="h-3 w-3" />}
                            {v.name}
                        </span>
                    ))}
                </div>
            )}

            <details className="mt-3 text-xs text-slate-600">
                <summary className="cursor-pointer select-none text-slate-500 hover:text-slate-800">What this check proves, its limits and cost</summary>
                <div className="mt-2 space-y-2">
                    <div className="flex flex-wrap gap-1">
                        {check.coverage.map((c) => (
                            <Pill key={c}>{c.replace(/_/g, ' ')}</Pill>
                        ))}
                    </div>
                    {check.limitations.length > 0 && (
                        <ul className="list-disc space-y-0.5 pl-5">
                            {check.limitations.map((l) => (
                                <li key={l}>{l}</li>
                            ))}
                        </ul>
                    )}
                    <p>
                        <span className="font-medium">Cost:</span> {check.costNote}
                    </p>
                    {check.sideEffectNote && (
                        <p>
                            <span className="font-medium">Side effects:</span> {check.sideEffectNote}
                        </p>
                    )}
                </div>
            </details>
        </div>
    );
}

export function ServiceDetail() {
    const { id = '' } = useParams();
    const [range, setRange] = useState<RangeKey>('24h');
    const refetchInterval = usePollInterval();
    const { data, isLoading, error } = useQuery({ queryKey: ['service', id], queryFn: () => api<Detail>(`/api/services/${encodeURIComponent(id)}`), refetchInterval });

    if (isLoading) return <Loading />;
    if (error || !data) return <ErrorNote error={error} />;

    const latestByCheck = new Map<string, ResultRow>();
    for (const row of data.recentResults) if (!latestByCheck.has(row.checkId)) latestByCheck.set(row.checkId, row);

    return (
        <>
            <Link to={data.category === 'external' ? '/external' : '/internal'} className="mb-3 inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-800">
                <ArrowLeft className="h-3.5 w-3.5" /> {data.category === 'external' ? 'External services' : 'Internal services'}
            </Link>
            <PageHeader
                title={data.name}
                description={data.description}
                actions={
                    <>
                        <CriticalityPill value={data.criticality} />
                        <StatusBadge status={data.status} size="md" />
                    </>
                }
            />

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {RANGES.map((r) => (
                    <div key={r.value} className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
                        <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Uptime {r.label}</div>
                        <div className="tabular mt-1.5 text-2xl font-semibold text-slate-900">{percent(data.uptime[r.value])}</div>
                    </div>
                ))}
            </div>

            <div className="mt-6 grid gap-6 lg:grid-cols-3">
                <Card title="If this service fails" className="lg:col-span-2">
                    <p className="text-sm text-slate-700">{data.impact}</p>
                    {data.features.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-1.5">
                            {data.features.map((f) => (
                                <Pill key={f.id} tone={f.required ? 'red' : 'slate'}>
                                    {f.name}
                                    {f.required ? '' : ' (partial)'}
                                </Pill>
                            ))}
                        </div>
                    )}
                </Card>
                <Card title="Where MyBooki uses it">
                    {data.sources.length ? (
                        <ul className="space-y-1 text-xs text-slate-600">
                            {data.sources.map((s) => (
                                <li key={s} className="break-all font-mono">
                                    {s}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-slate-500">No code references found in the reference projects.</p>
                    )}
                </Card>
            </div>

            <Card title="Response time and uptime" className="mt-6" actions={<Segmented value={range} options={RANGES} onChange={setRange} />}>
                <SeriesCharts range={range} serviceId={data.id} />
            </Card>

            <Card title={`Health checks (${data.checks.length})`} className="mt-6">
                <div className="space-y-4">
                    {data.checks.map((check) => (
                        <CheckPanel key={check.id} check={check} latest={latestByCheck.get(check.id)} />
                    ))}
                </div>
            </Card>

            <Card title={`APIs (${data.apis.length})`} className="mt-6" padded={false}>
                {data.apis.length ? (
                    <table className="min-w-full text-sm">
                        <tbody className="divide-y divide-slate-100">
                            {data.apis.map((a) => (
                                <tr key={a.id}>
                                    <td className="whitespace-nowrap px-5 py-2.5 font-mono text-xs text-slate-500">{a.id}</td>
                                    <td className="px-3 py-2.5">
                                        <div className="break-all font-mono text-xs text-slate-800">
                                            {a.method} {a.endpoint}
                                        </div>
                                        <div className="text-xs text-slate-500">{a.purpose}</div>
                                    </td>
                                    <td className="px-5 py-2.5 text-right">
                                        <Pill tone="violet">{STRATEGY_LABEL[a.strategy]}</Pill>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                ) : (
                    <div className="p-5">
                        <Empty title="No inventory entries for this service" />
                    </div>
                )}
            </Card>

            <Card title="Recent results" className="mt-6" padded={false}>
                {data.recentResults.length ? (
                    <div className="max-h-96 overflow-y-auto">
                        <table className="min-w-full text-sm">
                            <tbody className="divide-y divide-slate-100">
                                {data.recentResults.map((r) => (
                                    <tr key={r.id}>
                                        <td className="whitespace-nowrap px-5 py-2 text-xs text-slate-500">{dateTime(r.startedAt)}</td>
                                        <td className="px-3 py-2">
                                            <StatusBadge status={r.status} />
                                        </td>
                                        <td className="px-3 py-2 text-xs text-slate-600">{data.checks.find((c) => c.id === r.checkId)?.name ?? r.checkId}</td>
                                        <td className="tabular whitespace-nowrap px-3 py-2 text-right text-xs text-slate-600">{ms(r.latencyMs)}</td>
                                        <td className="max-w-md truncate px-5 py-2 text-xs text-slate-500" title={r.message}>
                                            {r.message}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                ) : (
                    <div className="p-5">
                        <Empty title="No results yet">Results appear after the first scheduled or manual run.</Empty>
                    </div>
                )}
            </Card>
        </>
    );
}
