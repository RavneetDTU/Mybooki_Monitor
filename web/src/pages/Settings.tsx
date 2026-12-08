import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { Button, Card, ErrorNote, Loading, PageHeader, Pill, StatusBadge } from '../components/ui';
import { api, ApiError } from '../lib/api';
import { interval, number } from '../lib/format';
import type { CheckView, Estimates, Settings as SettingsData, SettingsResponse } from '../lib/types';

function NumberField({ label, value, onChange, min, max, suffix }: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; suffix?: string }) {
    return (
        <label className="block text-sm text-slate-700">
            {label}
            <div className="mt-1 flex items-center gap-2">
                <input type="number" value={value} min={min} max={max} onChange={(e) => onChange(Number(e.target.value))} className="w-24 rounded-lg border-0 px-2.5 py-1.5 text-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-slate-500" />
                {suffix && <span className="text-xs text-slate-500">{suffix}</span>}
            </div>
        </label>
    );
}

function Toggle({ label, checked, onChange, hint }: { label: string; checked: boolean; onChange: (v: boolean) => void; hint?: string }) {
    return (
        <label className="flex items-start gap-3 text-sm text-slate-700">
            <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 rounded border-slate-300" />
            <span>
                {label}
                {hint && <span className="block text-xs text-slate-500">{hint}</span>}
            </span>
        </label>
    );
}

function CheckOverrides() {
    const queryClient = useQueryClient();
    const checks = useQuery({ queryKey: ['checks'], queryFn: () => api<CheckView[]>('/api/checks') });
    const [message, setMessage] = useState<string | null>(null);
    const save = useMutation({
        mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api(`/api/checks/${id}/override`, { method: 'PATCH', body }),
        onSuccess: () => {
            setMessage('Saved. The scheduler picks this up within a few seconds.');
            void queryClient.invalidateQueries({ queryKey: ['checks'] });
            void queryClient.invalidateQueries({ queryKey: ['estimates'] });
        },
        onError: (e) => setMessage(e instanceof ApiError ? e.message : 'Save failed'),
    });
    const reset = useMutation({
        mutationFn: (id: string) => api(`/api/checks/${id}/override`, { method: 'DELETE' }),
        onSuccess: () => {
            void queryClient.invalidateQueries({ queryKey: ['checks'] });
            void queryClient.invalidateQueries({ queryKey: ['estimates'] });
        },
    });
    if (checks.isLoading) return <Loading />;
    return (
        <Card title="Check schedule and enablement" padded={false} actions={message && <span className="text-xs text-slate-500">{message}</span>}>
            <div className="max-h-[32rem] overflow-y-auto">
                <table className="min-w-full text-sm">
                    <thead className="sticky top-0 bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                        <tr>
                            <th className="px-5 py-2.5">Check</th>
                            <th className="px-3 py-2.5">Status</th>
                            <th className="px-3 py-2.5">Interval</th>
                            <th className="px-3 py-2.5">Enabled</th>
                            <th className="px-5 py-2.5" />
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                        {checks.data?.map((c) => (
                            <tr key={c.id}>
                                <td className="px-5 py-2">
                                    <div className="text-slate-800">{c.name}</div>
                                    <div className="font-mono text-[11px] text-slate-400">
                                        {c.id} {c.cost !== 'free' && <Pill tone="amber">metered</Pill>}
                                    </div>
                                </td>
                                <td className="px-3 py-2">
                                    <StatusBadge status={c.status} />
                                </td>
                                <td className="px-3 py-2">
                                    <select
                                        value={c.intervalSec}
                                        onChange={(e) => save.mutate({ id: c.id, body: { intervalSec: Number(e.target.value) } })}
                                        className="rounded-md border-0 py-1 pl-2 pr-7 text-xs ring-1 ring-inset ring-slate-300"
                                    >
                                        {[...new Set([30, 60, 120, 300, 600, 900, 1800, 3600, 21600, c.intervalSec])]
                                            .filter((s) => s >= c.minIntervalSec)
                                            .sort((a, b) => a - b)
                                            .map((s) => (
                                                <option key={s} value={s}>
                                                    every {interval(s)}
                                                    {s === c.defaultIntervalSec ? ' (default)' : ''}
                                                </option>
                                            ))}
                                    </select>
                                </td>
                                <td className="px-3 py-2">
                                    <input
                                        type="checkbox"
                                        checked={c.enabled}
                                        onChange={(e) => {
                                            if (e.target.checked && c.sideEffects === 'creates_test_data' && !window.confirm(`${c.name} creates test data on production (${c.sideEffectNote ?? ''}). Enable only with approval. Continue?`)) return;
                                            save.mutate({ id: c.id, body: { enabled: e.target.checked } });
                                        }}
                                        className="h-4 w-4 rounded border-slate-300"
                                    />
                                </td>
                                <td className="px-5 py-2 text-right">
                                    {c.overridden && (
                                        <Button variant="ghost" onClick={() => reset.mutate(c.id)}>
                                            Reset
                                        </Button>
                                    )}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </Card>
    );
}

export function Settings() {
    const queryClient = useQueryClient();
    const { data, isLoading, error } = useQuery({ queryKey: ['settings'], queryFn: () => api<SettingsResponse>('/api/settings') });
    const estimates = useQuery({ queryKey: ['estimates'], queryFn: () => api<Estimates>('/api/estimates') });
    const [draft, setDraft] = useState<SettingsData | null>(null);
    const [saved, setSaved] = useState<string | null>(null);
    const [testResult, setTestResult] = useState<Record<string, string>>({});

    useEffect(() => {
        if (data && !draft) setDraft(data.settings);
    }, [data, draft]);

    const save = useMutation({
        mutationFn: (body: SettingsData) => api<SettingsData>('/api/settings', { method: 'PUT', body }),
        onSuccess: (value) => {
            setDraft(value);
            setSaved('Settings saved');
            void queryClient.invalidateQueries({ queryKey: ['settings'] });
        },
        onError: (e) => setSaved(e instanceof ApiError ? e.message : 'Save failed'),
    });
    const testAlert = async (channel: string) => {
        setTestResult((r) => ({ ...r, [channel]: 'Sending…' }));
        try {
            const res = await api<{ status: string; detail?: string }>('/api/alerts/test', { method: 'POST', body: { channel } });
            setTestResult((r) => ({ ...r, [channel]: res.detail ? `${res.status}: ${res.detail}` : res.status }));
        } catch (e) {
            setTestResult((r) => ({ ...r, [channel]: e instanceof Error ? e.message : 'failed' }));
        }
    };

    if (isLoading || !draft) return <Loading />;
    if (error || !data) return <ErrorNote error={error} />;
    const set = <K extends keyof SettingsData>(section: K, patch: Partial<SettingsData[K]>) => setDraft({ ...draft, [section]: { ...draft[section], ...patch } });

    return (
        <>
            <PageHeader
                title="Settings"
                description="Incident rules, alert channels, retention and per-check schedules. Credentials are set only through server environment variables and are never shown here."
                actions={
                    <>
                        {saved && <span className="text-xs text-slate-500">{saved}</span>}
                        <Button onClick={() => save.mutate(draft)} disabled={save.isPending}>
                            Save settings
                        </Button>
                    </>
                }
            />

            {draft.monitoring.paused && <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-800">Scheduled monitoring is paused. Results will turn Stale until it is resumed.</div>}

            <div className="grid gap-6 lg:grid-cols-2">
                <Card title="Incident rules">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <NumberField label="Open after consecutive failures" value={draft.incidents.failureThreshold} min={1} max={20} onChange={(v) => set('incidents', { failureThreshold: v })} />
                        <NumberField label="Resolve after consecutive successes" value={draft.incidents.recoveryThreshold} min={1} max={20} onChange={(v) => set('incidents', { recoveryThreshold: v })} />
                        <NumberField label="Escalate unacknowledged after" value={draft.incidents.escalationMinutes} min={5} max={1440} suffix="minutes" onChange={(v) => set('incidents', { escalationMinutes: v })} />
                        <NumberField label="Flapping cooldown" value={draft.incidents.flapCooldownMinutes} min={0} max={240} suffix="minutes" onChange={(v) => set('incidents', { flapCooldownMinutes: v })} />
                        <label className="block text-sm text-slate-700">
                            Alert for criticality up to
                            <select value={draft.incidents.alertMinCriticality} onChange={(e) => set('incidents', { alertMinCriticality: e.target.value })} className="mt-1 block rounded-lg border-0 py-1.5 pl-2.5 pr-8 text-sm ring-1 ring-inset ring-slate-300">
                                {['P0', 'P1', 'P2', 'P3'].map((p) => (
                                    <option key={p}>{p}</option>
                                ))}
                            </select>
                        </label>
                    </div>
                    <div className="mt-4 space-y-3">
                        <Toggle label="Degraded opens incidents" hint="Off by default: slow or partially failing checks are shown but do not page." checked={draft.incidents.degradedOpensIncident} onChange={(v) => set('incidents', { degradedOpensIncident: v })} />
                        <Toggle label="Pause all scheduled monitoring" checked={draft.monitoring.paused} onChange={(v) => set('monitoring', { paused: v })} />
                    </div>
                </Card>

                <Card title="Alert channels">
                    <p className="mb-3 text-xs text-slate-500">Channels stay disabled until their environment variables are set on the server.</p>
                    <ul className="space-y-3">
                        {data.channels.map((c) => (
                            <li key={c.id} className="flex flex-wrap items-center gap-3">
                                <Toggle label={c.label} checked={draft.alerts[c.id] && c.configured} onChange={(v) => set('alerts', { [c.id]: v })} hint={c.configured ? 'Configured' : `Not configured: ${c.missing.join(', ')}`} />
                                <span className="ml-auto flex items-center gap-2">
                                    {testResult[c.id] && <span className="text-xs text-slate-500">{testResult[c.id]}</span>}
                                    <Button variant="secondary" disabled={!c.configured} onClick={() => void testAlert(c.id)}>
                                        Send test
                                    </Button>
                                </span>
                            </li>
                        ))}
                    </ul>
                    <div className="mt-4 space-y-3 border-t border-slate-100 pt-4">
                        <Toggle label="Send recovery notifications" checked={draft.alerts.sendRecovery} onChange={(v) => set('alerts', { sendRecovery: v })} />
                        <Toggle label="Send escalation notifications" checked={draft.alerts.sendEscalation} onChange={(v) => set('alerts', { sendEscalation: v })} />
                    </div>
                </Card>

                <Card title="Data retention">
                    <div className="grid gap-4 sm:grid-cols-2">
                        <NumberField label="Raw results" value={draft.retention.rawDays} min={1} max={90} suffix="days" onChange={(v) => set('retention', { rawDays: v })} />
                        <NumberField label="Hourly rollups" value={draft.retention.rollupDays} min={7} max={400} suffix="days" onChange={(v) => set('retention', { rollupDays: v })} />
                    </div>
                    <p className="mt-3 text-xs text-slate-500">
                        Database: <span className="font-medium">{data.database === 'postgres' ? 'PostgreSQL' : 'SQLite (development)'}</span> · process role: {data.role}
                    </p>
                </Card>

                <Card title="Credentials and targets">
                    <ul className="grid gap-1.5 text-sm sm:grid-cols-2">
                        {data.configuration.map((c) => (
                            <li key={c.label} className="flex items-center gap-2">
                                <span className={`h-2 w-2 rounded-full ${c.configured ? 'bg-emerald-500' : 'bg-slate-300'}`} />
                                <span className={c.configured ? 'text-slate-800' : 'text-slate-500'}>{c.label}</span>
                            </li>
                        ))}
                    </ul>
                    <details className="mt-3 text-xs text-slate-600">
                        <summary className="cursor-pointer text-slate-500">Outbound host allowlist ({data.allowlist.length})</summary>
                        <div className="mt-2 font-mono text-[11px] leading-5">{data.allowlist.join(', ')}</div>
                    </details>
                </Card>
            </div>

            {estimates.data && (
                <Card title="Estimated monitoring request volume" className="mt-6">
                    <p className="text-xs text-slate-500">{estimates.data.note}</p>
                    <div className="mt-3 grid gap-4 sm:grid-cols-4">
                        <div>
                            <div className="text-xs text-slate-500">Per hour</div>
                            <div className="tabular text-lg font-semibold">{number(estimates.data.totals.perHour)}</div>
                        </div>
                        <div>
                            <div className="text-xs text-slate-500">Per day</div>
                            <div className="tabular text-lg font-semibold">{number(estimates.data.totals.perDay)}</div>
                        </div>
                        <div>
                            <div className="text-xs text-slate-500">Per 30 days</div>
                            <div className="tabular text-lg font-semibold">{number(estimates.data.totals.per30Days)}</div>
                        </div>
                        <div>
                            <div className="text-xs text-slate-500">Metered requests / 30 days</div>
                            <div className="tabular text-lg font-semibold text-amber-700">{number(estimates.data.totals.meteredPer30Days)}</div>
                        </div>
                    </div>
                    <table className="mt-4 min-w-full text-sm">
                        <thead className="text-left text-xs uppercase tracking-wide text-slate-500">
                            <tr>
                                <th className="py-1.5">Provider</th>
                                <th className="py-1.5 text-right">Per day</th>
                                <th className="py-1.5 text-right">Per 30 days</th>
                                <th className="py-1.5 text-right">Metered / 30 days</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                            {Object.entries(estimates.data.byProvider)
                                .filter(([, v]) => v.perDay > 0)
                                .map(([provider, v]) => (
                                    <tr key={provider}>
                                        <td className="py-1.5">{provider}</td>
                                        <td className="tabular py-1.5 text-right">{number(v.perDay)}</td>
                                        <td className="tabular py-1.5 text-right">{number(v.per30Days)}</td>
                                        <td className="tabular py-1.5 text-right">{number(v.metered)}</td>
                                    </tr>
                                ))}
                        </tbody>
                    </table>
                </Card>
            )}

            <div className="mt-6">
                <CheckOverrides />
            </div>
        </>
    );
}
