import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Card, ErrorNote, Loading, PageHeader, StatusBadge, StatusDot } from '../components/ui';
import { api } from '../lib/api';
import { usePollInterval } from '../lib/live';
import type { Feature } from '../lib/types';

export function Features() {
    const refetchInterval = usePollInterval();
    const { data, isLoading, error } = useQuery({ queryKey: ['features'], queryFn: () => api<Feature[]>('/api/features'), refetchInterval });
    if (isLoading) return <Loading />;
    if (error || !data) return <ErrorNote error={error} />;
    return (
        <>
            <PageHeader
                title="Business Features"
                description="What a restaurant or guest would notice. Each feature takes the worst status of the services it cannot work without; a failing supporting service marks it Degraded."
            />
            <div className="grid gap-4 lg:grid-cols-2">
                {data.map((feature) => (
                    <Card key={feature.id}>
                        <div className="flex items-start justify-between gap-3">
                            <div>
                                <h3 className="font-medium text-slate-900">{feature.name}</h3>
                                <p className="mt-0.5 text-sm text-slate-600">{feature.description}</p>
                            </div>
                            <StatusBadge status={feature.status} />
                        </div>
                        <div className="mt-3 text-xs">
                            <div className="mb-1 font-medium text-slate-500">Requires</div>
                            <div className="flex flex-wrap gap-x-3 gap-y-1">
                                {feature.requiredStatuses.map((s) => (
                                    <Link key={s.id} to={`/services/${s.id}`} className="inline-flex items-center gap-1.5 text-slate-700 hover:underline">
                                        <StatusDot status={s.status} /> {s.name}
                                    </Link>
                                ))}
                            </div>
                            {feature.supportStatuses.length > 0 && (
                                <>
                                    <div className="mb-1 mt-2 font-medium text-slate-500">Supported by</div>
                                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                                        {feature.supportStatuses.map((s) => (
                                            <Link key={s.id} to={`/services/${s.id}`} className="inline-flex items-center gap-1.5 text-slate-500 hover:underline">
                                                <StatusDot status={s.status} /> {s.name}
                                            </Link>
                                        ))}
                                    </div>
                                </>
                            )}
                            <div className="mt-3 break-words font-mono text-[11px] text-slate-400">{feature.evidence}</div>
                        </div>
                    </Card>
                ))}
            </div>
        </>
    );
}
