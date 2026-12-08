import { useQuery } from '@tanstack/react-query';
import { Area, AreaChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api } from '../lib/api';
import { percent } from '../lib/format';
import { usePollInterval } from '../lib/live';
import type { RangeKey, Series } from '../lib/types';
import { Empty, Loading } from './ui';

function tickFormat(range: RangeKey) {
    return (t: number) => {
        const d = new Date(t);
        if (range === '1h' || range === '24h') return d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
        return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    };
}

export function useSeries(range: RangeKey, filter: { serviceId?: string; checkId?: string }) {
    const params = new URLSearchParams({ range });
    if (filter.serviceId) params.set('serviceId', filter.serviceId);
    if (filter.checkId) params.set('checkId', filter.checkId);
    const refetchInterval = usePollInterval();
    return useQuery({ queryKey: ['series', range, filter.serviceId ?? '', filter.checkId ?? ''], queryFn: () => api<Series>(`/api/series?${params}`), refetchInterval });
}

export function SeriesCharts({ range, serviceId, checkId, height = 220 }: { range: RangeKey; serviceId?: string; checkId?: string; height?: number }) {
    const { data, isLoading } = useSeries(range, { serviceId, checkId });
    if (isLoading) return <Loading />;
    if (!data || data.points.length === 0) return <Empty title="No results recorded in this range yet">Charts only show real check executions. Nothing is backfilled or simulated.</Empty>;
    const fmt = tickFormat(range);
    const points = data.points.map((p) => ({ ...p, uptimePct: p.uptime == null ? null : +(p.uptime * 100).toFixed(2) }));
    return (
        <div className="grid gap-6 lg:grid-cols-2">
            <div>
                <div className="mb-2 flex items-baseline justify-between">
                    <h3 className="text-sm font-medium text-slate-700">Response time</h3>
                    <span className="text-xs text-slate-500">average and max per bucket</span>
                </div>
                <ResponsiveContainer width="100%" height={height}>
                    <LineChart data={points} margin={{ top: 5, right: 8, left: -10, bottom: 0 }}>
                        <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickFormatter={fmt} tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" />
                        <YAxis tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" unit=" ms" width={70} />
                        <Tooltip labelFormatter={(t) => new Date(Number(t)).toLocaleString()} formatter={(v, name) => [`${v} ms`, name === 'avgLatencyMs' ? 'Average' : 'Max']} />
                        <Line type="monotone" dataKey="avgLatencyMs" stroke="#0f172a" strokeWidth={2} dot={false} isAnimationActive={false} />
                        <Line type="monotone" dataKey="maxLatencyMs" stroke="#94a3b8" strokeWidth={1} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
                    </LineChart>
                </ResponsiveContainer>
            </div>
            <div>
                <div className="mb-2 flex items-baseline justify-between">
                    <h3 className="text-sm font-medium text-slate-700">Uptime</h3>
                    <span className="text-xs text-slate-500">
                        {percent(data.uptime)} over {data.samples.toLocaleString()} checks
                    </span>
                </div>
                <ResponsiveContainer width="100%" height={height}>
                    <AreaChart data={points} margin={{ top: 5, right: 8, left: -10, bottom: 0 }}>
                        <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
                        <XAxis dataKey="t" type="number" domain={['dataMin', 'dataMax']} tickFormatter={fmt} tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" />
                        <YAxis domain={[0, 100]} tick={{ fontSize: 11, fill: '#64748b' }} stroke="#cbd5e1" unit="%" width={55} />
                        <Tooltip labelFormatter={(t) => new Date(Number(t)).toLocaleString()} formatter={(v) => [`${v}%`, 'Uptime']} />
                        <Area type="stepAfter" dataKey="uptimePct" stroke="#10b981" fill="#10b98122" strokeWidth={2} isAnimationActive={false} />
                    </AreaChart>
                </ResponsiveContainer>
            </div>
        </div>
    );
}
