import { useEffect, useState } from 'react';
import type { SchedulerInfo } from '../lib/types';
import { relativeTime } from '../lib/format';

/**
 * Countdown to the next scheduled check, taken from the backend's persisted next_run_at.
 * Server/client clock skew is removed using the overview's generatedAt timestamp.
 */
export function Countdown({ scheduler, generatedAt }: { scheduler: SchedulerInfo; generatedAt: number }) {
    const [now, setNow] = useState(Date.now());
    const [skew] = useState(() => Date.now() - generatedAt);
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 1000);
        return () => window.clearInterval(timer);
    }, []);

    const serverNow = now - skew;
    const remaining = scheduler.nextRunAt ? Math.max(0, Math.ceil((scheduler.nextRunAt - serverNow) / 1000)) : null;
    const interval = scheduler.intervalSec ?? 60;
    const progress = remaining == null ? 0 : Math.min(1, Math.max(0, 1 - remaining / interval));

    let label: string;
    if (!scheduler.healthy) label = 'Scheduler not running';
    else if (remaining == null) label = 'No active checks';
    else if (remaining === 0) label = 'Running checks…';
    else label = `Next check in ${remaining}s`;

    return (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">Scheduler</div>
            <div className={`tabular mt-1.5 text-2xl font-semibold ${scheduler.healthy ? 'text-slate-900' : 'text-red-600'}`}>{label}</div>
            <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
                <div className={`h-full rounded-full transition-[width] duration-1000 ease-linear ${scheduler.healthy ? 'bg-emerald-500' : 'bg-red-400'}`} style={{ width: `${progress * 100}%` }} />
            </div>
            <div className="mt-1.5 text-xs text-slate-500">
                Last run {relativeTime(scheduler.lastRunAt ?? null, serverNow)} · heartbeat {relativeTime(scheduler.heartbeatAt, serverNow)}
            </div>
        </div>
    );
}
