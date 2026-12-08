import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { Button, Card, Empty, ErrorNote, Loading, PageHeader, Select, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, ms } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { CheckView, ResultRow, ServiceSummary } from '../lib/types';

export function Logs() {
    const [status, setStatus] = useState('');
    const [serviceId, setServiceId] = useState('');
    const [trigger, setTrigger] = useState('');
    const [open, setOpen] = useState<number | null>(null);
    const refetchInterval = usePollInterval();
    const services = useQuery({ queryKey: ['services'], queryFn: () => api<Array<ServiceSummary & { checks: CheckView[] }>>('/api/services') });
    const checkName = new Map((services.data ?? []).flatMap((s) => s.checks.map((c) => [c.id, `${s.name} · ${c.name}`] as const)));

    const query = useInfiniteQuery({
        queryKey: ['logs', status, serviceId, trigger],
        initialPageParam: 0,
        queryFn: ({ pageParam }) => {
            const params = new URLSearchParams({ limit: '50' });
            if (status) params.set('status', status);
            if (serviceId) params.set('serviceId', serviceId);
            if (trigger) params.set('trigger', trigger);
            if (pageParam) params.set('before', String(pageParam));
            return api<{ items: ResultRow[]; nextBefore: number | null }>(`/api/logs?${params}`);
        },
        getNextPageParam: (last) => last.nextBefore ?? undefined,
        refetchInterval,
    });
    const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

    return (
        <>
            <PageHeader
                title="Monitoring Logs"
                description="Every check execution, newest first. Messages are redacted before storage; raw provider responses are never kept."
                actions={
                    <div className="flex flex-wrap gap-2">
                        <Select label="Status" value={status} onChange={setStatus}>
                            <option value="">All statuses</option>
                            <option value="operational">Operational</option>
                            <option value="degraded">Degraded</option>
                            <option value="down">Down</option>
                            <option value="auth_failed">Authentication Failed</option>
                        </Select>
                        <Select label="Service" value={serviceId} onChange={setServiceId}>
                            <option value="">All services</option>
                            {services.data?.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {s.name}
                                </option>
                            ))}
                        </Select>
                        <Select label="Trigger" value={trigger} onChange={setTrigger}>
                            <option value="">Scheduled + manual</option>
                            <option value="schedule">Scheduled</option>
                            <option value="manual">Manual (Run Check Now)</option>
                        </Select>
                    </div>
                }
            />
            {query.isLoading && <Loading />}
            {query.error && <ErrorNote error={query.error} />}
            {!query.isLoading && rows.length === 0 && <Empty title="No check results yet">Results are written by the scheduler as checks run.</Empty>}
            {rows.length > 0 && (
                <Card padded={false}>
                    <div className="overflow-x-auto">
                        <table className="min-w-full text-sm">
                            <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                                <tr>
                                    <th className="px-5 py-2.5">Time</th>
                                    <th className="px-3 py-2.5">Check</th>
                                    <th className="px-3 py-2.5">Status</th>
                                    <th className="px-3 py-2.5 text-right">Latency</th>
                                    <th className="px-3 py-2.5">HTTP</th>
                                    <th className="px-5 py-2.5">Message</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {rows.map((r) => (
                                    <Fragment key={r.id}>
                                        <tr className="cursor-pointer hover:bg-slate-50/70" onClick={() => setOpen(open === r.id ? null : r.id)}>
                                            <td className="whitespace-nowrap px-5 py-2 text-xs text-slate-500">{dateTime(r.startedAt)}</td>
                                            <td className="px-3 py-2 text-xs text-slate-700">
                                                {checkName.get(r.checkId) ?? r.checkId}
                                                {r.trigger === 'manual' && <span className="ml-1 text-[10px] text-slate-400">(manual)</span>}
                                            </td>
                                            <td className="px-3 py-2">
                                                <StatusBadge status={r.status} />
                                            </td>
                                            <td className="tabular whitespace-nowrap px-3 py-2 text-right text-xs">{ms(r.latencyMs)}</td>
                                            <td className="px-3 py-2 text-xs text-slate-500">{r.httpStatus ?? '—'}</td>
                                            <td className="max-w-lg truncate px-5 py-2 text-xs text-slate-600">{r.message}</td>
                                        </tr>
                                        {open === r.id && (
                                            <tr className="bg-slate-50/60">
                                                <td colSpan={6} className="px-5 py-3 text-xs text-slate-600">
                                                    <div>{r.message}</div>
                                                    <div className="mt-1 text-slate-500">
                                                        Attempts: {r.attempts} · Category: {r.errorCategory ?? '—'} · Trigger: {r.trigger}
                                                    </div>
                                                    {r.validations.length > 0 && (
                                                        <ul className="mt-2 space-y-0.5">
                                                            {r.validations.map((v) => (
                                                                <li key={v.name} className={v.passed ? 'text-emerald-700' : 'text-red-700'}>
                                                                    {v.passed ? '✓' : '✗'} {v.name}
                                                                    {v.detail ? ` — ${v.detail}` : ''}
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                ))}
                            </tbody>
                        </table>
                    </div>
                    {query.hasNextPage && (
                        <div className="border-t border-slate-100 p-3 text-center">
                            <Button variant="ghost" onClick={() => void query.fetchNextPage()} disabled={query.isFetchingNextPage}>
                                Load older results
                            </Button>
                        </div>
                    )}
                </Card>
            )}
        </>
    );
}
