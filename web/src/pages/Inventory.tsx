import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { Card, CriticalityPill, ErrorNote, Loading, PageHeader, Pill, Select, StatusBadge } from '../components/ui';
import { api } from '../lib/api';
import { relativeTime, STRATEGY_LABEL } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { ApiEntry } from '../lib/types';

interface InventoryData {
    total: number;
    strategyCounts: Record<string, number>;
    items: ApiEntry[];
    healthChecks: Array<{ id: string; description: string; checkIds: string[]; note: string }>;
}

export function Inventory() {
    const refetchInterval = usePollInterval();
    const { data, isLoading, error } = useQuery({ queryKey: ['inventory'], queryFn: () => api<InventoryData>('/api/inventory'), refetchInterval });
    const [strategy, setStrategy] = useState('all');
    const [origin, setOrigin] = useState('all');
    const [search, setSearch] = useState('');

    const items = useMemo(() => {
        const q = search.trim().toLowerCase();
        return (data?.items ?? []).filter(
            (a) =>
                (strategy === 'all' || a.strategy === strategy) &&
                (origin === 'all' || a.origin === origin) &&
                (!q || `${a.id} ${a.method} ${a.endpoint} ${a.purpose} ${a.serviceName} ${a.source}`.toLowerCase().includes(q)),
        );
    }, [data, strategy, origin, search]);

    if (isLoading) return <Loading />;
    if (error || !data) return <ErrorNote error={error} />;

    return (
        <>
            <PageHeader
                title="API Inventory"
                description={`${data.total} APIs covered by the five monitored services. Phone-server routes are represented by the single phone.booki.co.za check.`}
            />
            <div className="mb-4 flex flex-wrap gap-2">
                {Object.entries(data.strategyCounts).map(([key, count]) => (
                    <button key={key} type="button" onClick={() => setStrategy(strategy === key ? 'all' : key)} className={`rounded-full px-3 py-1 text-xs ring-1 ${strategy === key ? 'bg-slate-900 text-white ring-slate-900' : 'bg-white text-slate-600 ring-slate-200 hover:ring-slate-300'}`}>
                        {STRATEGY_LABEL[key] ?? key} · {count}
                    </button>
                ))}
            </div>
            <Card
                padded={false}
                title={`${items.length} shown`}
                actions={
                    <div className="flex items-center gap-2">
                        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search endpoint, id, file…" className="w-56 rounded-lg border-0 px-2.5 py-1.5 text-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-slate-500" />
                        <Select label="Origin" value={origin} onChange={setOrigin}>
                            <option value="all">Internal + external</option>
                            <option value="internal">Internal</option>
                            <option value="external">External</option>
                        </Select>
                    </div>
                }
            >
                <div className="overflow-x-auto">
                    <table className="min-w-full text-sm">
                        <thead className="bg-slate-50 text-left text-xs font-medium uppercase tracking-wide text-slate-500">
                            <tr>
                                <th className="px-5 py-2.5">ID</th>
                                <th className="px-3 py-2.5">Endpoint</th>
                                <th className="px-3 py-2.5">Service</th>
                                <th className="px-3 py-2.5">Strategy</th>
                                <th className="px-3 py-2.5">Status</th>
                                <th className="px-5 py-2.5">Last checked</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 align-top">
                            {items.map((a) => (
                                <tr key={a.id} className="hover:bg-slate-50/70">
                                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-500">{a.id}</td>
                                    <td className="max-w-md px-3 py-3">
                                        <div className="break-all font-mono text-xs text-slate-800">
                                            <span className="font-semibold">{a.method}</span> {a.endpoint}
                                        </div>
                                        <div className="mt-0.5 text-xs text-slate-600">{a.purpose}</div>
                                        <div className="mt-0.5 break-all text-[11px] text-slate-400">{a.source}</div>
                                    </td>
                                    <td className="px-3 py-3">
                                        <Link to={`/services/${a.serviceId}`} className="text-xs font-medium text-slate-700 hover:underline">
                                            {a.serviceName}
                                        </Link>
                                        <div className="mt-1">
                                            <CriticalityPill value={a.criticality} />
                                        </div>
                                    </td>
                                    <td className="max-w-xs px-3 py-3">
                                        <Pill tone={a.strategy === 'manual' ? 'amber' : a.strategy.startsWith('not_') ? 'slate' : 'violet'}>{STRATEGY_LABEL[a.strategy]}</Pill>
                                        <div className="mt-1 text-[11px] text-slate-500">{a.reason}</div>
                                    </td>
                                    <td className="px-3 py-3">{a.status ? <StatusBadge status={a.status} /> : <span className="text-xs text-slate-400">No automated check</span>}</td>
                                    <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-500">{relativeTime(a.lastCheckedAt)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </Card>

            <Card title="Inventory health checks H01–H13" className="mt-6" padded={false}>
                <table className="min-w-full text-sm">
                    <tbody className="divide-y divide-slate-100">
                        {data.healthChecks.map((h) => (
                            <tr key={h.id}>
                                <td className="px-5 py-2.5 font-mono text-xs text-slate-500">{h.id}</td>
                                <td className="px-3 py-2.5 text-slate-800">{h.description}</td>
                                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">{h.checkIds.join(', ')}</td>
                                <td className="px-5 py-2.5 text-xs text-slate-600">{h.note}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </Card>
        </>
    );
}
