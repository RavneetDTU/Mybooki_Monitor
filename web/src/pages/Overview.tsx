import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Countdown } from '../components/Countdown';
import { Card, CriticalityPill, ErrorNote, Loading, PageHeader, Stat, StatusBadge, StatusDot, STATUS_META } from '../components/ui';
import { api } from '../lib/api';
import { ms, percent, relativeTime } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { Incident, Overview as OverviewData, ServiceSummary, Status } from '../lib/types';

const ORDER: Status[] = ['down', 'auth_failed', 'stale', 'degraded', 'unknown', 'operational', 'not_configured', 'disabled'];

function ServiceTile({ service }: { service: ServiceSummary }) {
    return (
        <Link to={`/services/${service.id}`} className="group flex flex-col rounded-lg border border-slate-200 bg-white p-3.5 transition hover:border-slate-300 hover:shadow-sm">
            <div className="flex items-center gap-2">
                <StatusDot status={service.status} pulse />
                <span className="truncate text-sm font-medium text-slate-800 group-hover:text-slate-950">{service.name}</span>
                <span className="ml-auto">
                    <CriticalityPill value={service.criticality} />
                </span>
            </div>
            <div className="mt-1.5 text-xs text-slate-500">{STATUS_META[service.status].label}</div>
            <div className="tabular mt-2 flex gap-3 text-[11px] text-slate-500">
                <span>{ms(service.latencyMs)}</span>
                <span>{percent(service.uptime24h)} 24h</span>
                <span className="ml-auto">{relativeTime(service.lastCheckedAt)}</span>
            </div>
        </Link>
    );
}

export function Overview() {
    const refetchInterval = usePollInterval();
    const { data, isLoading, error } = useQuery({ queryKey: ['overview'], queryFn: () => api<OverviewData>('/api/overview'), refetchInterval });
    const incidents = useQuery({ queryKey: ['incidents', 'open'], queryFn: () => api<{ items: Incident[] }>('/api/incidents?status=open&limit=5'), refetchInterval });

    if (isLoading) return <Loading />;
    if (error || !data) return <ErrorNote error={error} />;

    const external = data.services.filter((s) => s.category === 'external');
    const internal = data.services.filter((s) => s.category === 'internal');
    const problems = data.services.filter((s) => ['down', 'auth_failed', 'stale', 'degraded'].includes(s.status));
    const sort = (list: ServiceSummary[]) => [...list].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || a.criticality.localeCompare(b.criticality));

    return (
        <>
            <PageHeader
                title="Overview"
                description="Live status of phone.booki.co.za, PayFast, Twilio, OpenAI, and BookiOps. The phone server check covers every API on that host."
                actions={<StatusBadge status={data.overall} size="md" />}
            />

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <Countdown scheduler={data.scheduler} generatedAt={data.generatedAt} />
                <Stat label="Open incidents" value={data.openIncidents} tone={data.openIncidents ? 'bad' : 'good'} hint={data.openIncidents ? 'Needs attention' : 'No active incidents'} />
                <Stat label="Uptime (24 h)" value={percent(data.uptime24h)} hint="Across all executed checks" tone={data.uptime24h == null ? 'default' : data.uptime24h > 0.99 ? 'good' : 'warn'} />
                <Stat
                    label="Checks"
                    value={`${data.checkCounts.active} / ${data.checkCounts.total}`}
                    hint={`${data.checkCounts.notConfigured} not configured · ${data.checkCounts.disabled} disabled`}
                />
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
                {ORDER.filter((s) => data.counts[s]).map((status) => (
                    <span key={status} className="inline-flex items-center gap-1.5 rounded-full bg-white px-2.5 py-1 text-xs text-slate-600 ring-1 ring-slate-200">
                        <StatusDot status={status} /> {data.counts[status]} {STATUS_META[status].label}
                    </span>
                ))}
            </div>

            {(problems.length > 0 || (incidents.data?.items.length ?? 0) > 0) && (
                <Card title="Needs attention" className="mt-6" padded={false}>
                    <ul className="divide-y divide-slate-100">
                        {incidents.data?.items.map((incident) => (
                            <li key={`i${incident.id}`} className="flex items-center gap-3 px-5 py-3 text-sm">
                                <StatusBadge status={incident.last_status} />
                                <Link to="/incidents" className="font-medium text-slate-800 hover:underline">
                                    {incident.title}
                                </Link>
                                <span className="ml-auto text-xs text-slate-500">opened {relativeTime(incident.opened_at)}</span>
                            </li>
                        ))}
                        {problems
                            .filter((s) => !incidents.data?.items.some((i) => i.service_id === s.id))
                            .map((service) => (
                                <li key={service.id} className="flex items-center gap-3 px-5 py-3 text-sm">
                                    <StatusBadge status={service.status} />
                                    <Link to={`/services/${service.id}`} className="font-medium text-slate-800 hover:underline">
                                        {service.name}
                                    </Link>
                                    <span className="truncate text-slate-500">{service.message}</span>
                                </li>
                            ))}
                    </ul>
                </Card>
            )}

            <Card title={`External services (${external.length})`} className="mt-6" actions={<Link to="/external" className="text-xs font-medium text-slate-600 hover:text-slate-900">View all →</Link>}>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {sort(external).map((service) => (
                        <ServiceTile key={service.id} service={service} />
                    ))}
                </div>
            </Card>

            <Card title={`Internal MyBooki services (${internal.length})`} className="mt-6" actions={<Link to="/internal" className="text-xs font-medium text-slate-600 hover:text-slate-900">View all →</Link>}>
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    {sort(internal).map((service) => (
                        <ServiceTile key={service.id} service={service} />
                    ))}
                </div>
            </Card>
        </>
    );
}
