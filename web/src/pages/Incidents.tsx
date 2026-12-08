import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router';
import { Button, Card, CriticalityPill, Empty, ErrorNote, Loading, PageHeader, Pill, Segmented, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { dateTime, duration, relativeTime } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { Incident } from '../lib/types';

export function Incidents() {
    const queryClient = useQueryClient();
    const refetchInterval = usePollInterval();
    const [filter, setFilter] = useState<'open' | 'resolved' | 'all'>('open');
    const { data, isLoading, error } = useQuery({
        queryKey: ['incidents', filter],
        queryFn: () => api<{ items: Incident[] }>(`/api/incidents?limit=100${filter === 'all' ? '' : `&status=${filter}`}`),
        refetchInterval,
    });
    const ack = useMutation({
        mutationFn: (id: number) => api(`/api/incidents/${id}/acknowledge`, { method: 'POST' }),
        onSuccess: () => void queryClient.invalidateQueries({ queryKey: ['incidents'] }),
    });

    return (
        <>
            <PageHeader
                title="Incidents"
                description="An incident opens after consecutive failed checks (default 2) and resolves after the check passes again. One open incident per check; alerts are deduplicated, flapping checks are suppressed, and unacknowledged incidents escalate once."
                actions={
                    <Segmented
                        value={filter}
                        onChange={setFilter}
                        options={[
                            { value: 'open', label: 'Open' },
                            { value: 'resolved', label: 'Resolved' },
                            { value: 'all', label: 'All' },
                        ]}
                    />
                }
            />
            {isLoading && <Loading />}
            {error && <ErrorNote error={error} />}
            {data && data.items.length === 0 && <Empty title={filter === 'open' ? 'No open incidents' : 'No incidents recorded'}>Incidents are created only from real check failures.</Empty>}
            <div className="space-y-4">
                {data?.items.map((incident) => (
                    <Card key={incident.id} padded>
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-mono text-xs text-slate-400">#{incident.id}</span>
                                    <CriticalityPill value={incident.severity} />
                                    {incident.status === 'open' ? <StatusBadge status={incident.last_status} /> : <Pill tone="emerald">Resolved</Pill>}
                                    {incident.escalated_at && <Pill tone="red">Escalated</Pill>}
                                    {incident.acknowledged_at && <Pill>Acknowledged by {incident.acknowledged_by}</Pill>}
                                    {incident.opened_alert_suppressed === 1 && <Pill tone="amber">Alert suppressed</Pill>}
                                </div>
                                <h3 className="mt-1.5 font-medium text-slate-900">
                                    <Link to={`/services/${incident.service_id}`} className="hover:underline">
                                        {incident.title}
                                    </Link>
                                </h3>
                                <p className="mt-1 text-sm text-slate-600">{incident.last_message}</p>
                            </div>
                            {incident.status === 'open' && !incident.acknowledged_at && (
                                <Button variant="secondary" onClick={() => ack.mutate(incident.id)} disabled={ack.isPending}>
                                    Acknowledge
                                </Button>
                            )}
                        </div>
                        <dl className="mt-3 grid gap-2 text-xs sm:grid-cols-4">
                            <div>
                                <dt className="text-slate-500">Opened</dt>
                                <dd title={dateTime(incident.opened_at)}>{relativeTime(incident.opened_at)}</dd>
                            </div>
                            <div>
                                <dt className="text-slate-500">{incident.resolved_at ? 'Resolved' : 'Last failure'}</dt>
                                <dd>{relativeTime(incident.resolved_at ?? incident.last_failure_at)}</dd>
                            </div>
                            <div>
                                <dt className="text-slate-500">Duration</dt>
                                <dd>{duration(incident.durationMs)}</dd>
                            </div>
                            <div>
                                <dt className="text-slate-500">Failed checks</dt>
                                <dd>{incident.failure_count}</dd>
                            </div>
                        </dl>
                        {incident.alerts.length > 0 && (
                            <div className="mt-3 border-t border-slate-100 pt-3">
                                <div className="mb-1.5 text-xs font-medium text-slate-500">Notifications</div>
                                <ul className="space-y-1 text-xs text-slate-600">
                                    {incident.alerts.map((a) => (
                                        <li key={a.id} className="flex flex-wrap gap-2">
                                            <span className="text-slate-400">{dateTime(a.created_at)}</span>
                                            <span className="font-medium">{a.kind}</span>
                                            <span>via {a.channel}</span>
                                            <Pill tone={a.status === 'sent' ? 'emerald' : a.status === 'failed' ? 'red' : 'slate'}>{a.status}</Pill>
                                            {a.detail && <span className="text-slate-500">{a.detail}</span>}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        )}
                    </Card>
                ))}
            </div>
        </>
    );
}
