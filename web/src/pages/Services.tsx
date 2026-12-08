import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Card, CriticalityPill, ErrorNote, Loading, PageHeader, Select, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { interval, ms, percent, relativeTime } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { CheckView, ServiceSummary } from '../lib/types';

type ServiceWithChecks = ServiceSummary & { checks: CheckView[] };

export function Services({ category }: { category: 'external' | 'internal' }) {
    const refetchInterval = usePollInterval();
    const { data, isLoading, error } = useQuery({ queryKey: ['services'], queryFn: () => api<ServiceWithChecks[]>('/api/services'), refetchInterval });
    const [status, setStatus] = useState('all');

    const groups = useMemo(() => {
        const list = (data ?? []).filter((s) => s.category === category && (status === 'all' || s.status === status));
        const map = new Map<string, ServiceWithChecks[]>();
        for (const service of list) map.set(service.group, [...(map.get(service.group) ?? []), service]);
        return [...map.entries()];
    }, [data, category, status]);

    if (isLoading) return <Loading />;
    if (error) return <ErrorNote error={error} />;

    return (
        <>
            <PageHeader
                title={category === 'external' ? 'External Services' : 'Internal Services'}
                description={
                    category === 'external'
                        ? 'Third-party providers MyBooki depends on. Checks use monitoring-only credentials and read-only or free endpoints.'
                        : 'MyBooki-owned applications and workers. Only GET requests and WebSocket upgrades are sent to production hosts.'
                }
                actions={
                    <Select label="Filter by status" value={status} onChange={setStatus}>
                        <option value="all">All statuses</option>
                        <option value="operational">Operational</option>
                        <option value="degraded">Degraded</option>
                        <option value="down">Down</option>
                        <option value="auth_failed">Authentication Failed</option>
                        <option value="stale">Stale</option>
                        <option value="not_configured">Not Configured</option>
                        <option value="disabled">Disabled</option>
                        <option value="unknown">Unknown</option>
                    </Select>
                }
            />
            <div className="space-y-6">
                {groups.map(([group, services]) => (
                    <Card key={group} title={group} padded={false}>
                        <div className="overflow-x-auto">
                            <table className="min-w-full text-sm">
                                <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                                    <tr>
                                        <th className="px-5 py-2.5">Service</th>
                                        <th className="px-3 py-2.5">Status</th>
                                        <th className="px-3 py-2.5">Checks</th>
                                        <th className="px-3 py-2.5">Interval</th>
                                        <th className="px-3 py-2.5 text-right">Latency</th>
                                        <th className="px-3 py-2.5 text-right">Uptime 24 h</th>
                                        <th className="px-5 py-2.5 text-right">Last checked</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {services.map((service) => {
                                        const active = service.checks.filter((c) => c.configStatus === 'ready');
                                        const fastest = active.length ? Math.min(...active.map((c) => c.intervalSec)) : null;
                                        return (
                                            <tr key={service.id} className="hover:bg-slate-50/70">
                                                <td className="px-5 py-3">
                                                    <Link to={`/services/${service.id}`} className="font-medium text-slate-900 hover:underline">
                                                        {service.name}
                                                    </Link>
                                                    <div className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-500">
                                                        <CriticalityPill value={service.criticality} /> {service.provider}
                                                    </div>
                                                    {service.message && <div className="mt-1 max-w-md truncate text-xs text-slate-500" title={service.message}>{service.message}</div>}
                                                </td>
                                                <td className="px-3 py-3">
                                                    <StatusBadge status={service.status} />
                                                </td>
                                                <td className="tabular px-3 py-3 text-slate-600">
                                                    {service.activeChecks}/{service.checkCount} active
                                                </td>
                                                <td className="px-3 py-3 text-slate-600">{fastest ? `every ${interval(fastest)}` : '—'}</td>
                                                <td className="tabular px-3 py-3 text-right text-slate-700">{ms(service.latencyMs)}</td>
                                                <td className="tabular px-3 py-3 text-right text-slate-700">{percent(service.uptime24h)}</td>
                                                <td className="px-5 py-3 text-right text-slate-500">{relativeTime(service.lastCheckedAt)}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </Card>
                ))}
                {groups.length === 0 && <div className="text-sm text-slate-500">No services match this filter.</div>}
            </div>
        </>
    );
}
