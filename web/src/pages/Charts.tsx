import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { SeriesCharts } from '../components/SeriesChart';
import { Card, PageHeader, Segmented, Select } from '../components/ui';
import { api } from '../lib/api';
import type { CheckView, RangeKey, ServiceSummary } from '../lib/types';

export function Charts() {
    const [range, setRange] = useState<RangeKey>('24h');
    const [serviceId, setServiceId] = useState('');
    const [checkId, setCheckId] = useState('');
    const services = useQuery({ queryKey: ['services'], queryFn: () => api<Array<ServiceSummary & { checks: CheckView[] }>>('/api/services') });
    const checks = services.data?.find((s) => s.id === serviceId)?.checks.filter((c) => c.configStatus === 'ready') ?? [];

    return (
        <>
            <PageHeader
                title="Response Times & Uptime"
                description="Built only from recorded check executions. 1 h and 24 h use raw results; 7 d and 30 d use hourly rollups. Uptime counts Operational and Degraded as up."
                actions={
                    <Segmented
                        value={range}
                        onChange={setRange}
                        options={[
                            { value: '1h', label: '1 h' },
                            { value: '24h', label: '24 h' },
                            { value: '7d', label: '7 d' },
                            { value: '30d', label: '30 d' },
                        ]}
                    />
                }
            />
            <Card
                title={serviceId ? services.data?.find((s) => s.id === serviceId)?.name : 'All monitored checks'}
                actions={
                    <div className="flex gap-2">
                        <Select
                            label="Service"
                            value={serviceId}
                            onChange={(v) => {
                                setServiceId(v);
                                setCheckId('');
                            }}
                        >
                            <option value="">All services</option>
                            {services.data?.map((s) => (
                                <option key={s.id} value={s.id}>
                                    {s.name}
                                </option>
                            ))}
                        </Select>
                        {serviceId && (
                            <Select label="Check" value={checkId} onChange={setCheckId}>
                                <option value="">All checks</option>
                                {checks.map((c) => (
                                    <option key={c.id} value={c.id}>
                                        {c.name}
                                    </option>
                                ))}
                            </Select>
                        )}
                    </div>
                }
            >
                <SeriesCharts range={range} serviceId={serviceId || undefined} checkId={checkId || undefined} height={280} />
            </Card>
        </>
    );
}
