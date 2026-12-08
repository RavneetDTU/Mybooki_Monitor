import { useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';

type Mode = 'connecting' | 'live' | 'polling';

const LiveContext = createContext<{ mode: Mode; lastEventAt: number | null }>({ mode: 'connecting', lastEventAt: null });

export const useLive = () => useContext(LiveContext);

/** Polling interval react-query should use: slow when SSE is connected, 30 s fallback otherwise. */
export function usePollInterval() {
    const { mode } = useLive();
    return mode === 'live' ? 60_000 : 30_000;
}

/**
 * Subscribes to /api/events. New results invalidate only the queries that can change; if the stream fails,
 * the app falls back to 30 s polling and keeps retrying the stream.
 */
export function LiveProvider({ children }: { children: ReactNode }) {
    const queryClient = useQueryClient();
    const [mode, setMode] = useState<Mode>('connecting');
    const [lastEventAt, setLastEventAt] = useState<number | null>(null);
    const pending = useRef<{ checks: Set<string>; services: Set<string>; incidents: boolean; timer: number | null }>({ checks: new Set(), services: new Set(), incidents: false, timer: null });

    useEffect(() => {
        let source: EventSource | null = null;
        let retry: number | null = null;
        let closed = false;

        const flush = () => {
            const p = pending.current;
            p.timer = null;
            void queryClient.invalidateQueries({ queryKey: ['overview'] });
            void queryClient.invalidateQueries({ queryKey: ['services'] });
            void queryClient.invalidateQueries({ queryKey: ['logs'] });
            void queryClient.invalidateQueries({ queryKey: ['series'] });
            void queryClient.invalidateQueries({ queryKey: ['inventory'] });
            void queryClient.invalidateQueries({ queryKey: ['features'] });
            for (const id of p.services) void queryClient.invalidateQueries({ queryKey: ['service', id] });
            for (const id of p.checks) void queryClient.invalidateQueries({ queryKey: ['check', id] });
            if (p.incidents) void queryClient.invalidateQueries({ queryKey: ['incidents'] });
            p.checks.clear();
            p.services.clear();
            p.incidents = false;
        };
        const schedule = () => {
            if (pending.current.timer == null) pending.current.timer = window.setTimeout(flush, 1500);
        };

        const connect = () => {
            if (closed) return;
            source = new EventSource('/api/events', { withCredentials: true });
            source.addEventListener('hello', () => setMode('live'));
            source.addEventListener('results', (event) => {
                setLastEventAt(Date.now());
                for (const row of JSON.parse((event as MessageEvent).data) as Array<{ checkId: string; serviceId: string }>) {
                    pending.current.checks.add(row.checkId);
                    pending.current.services.add(row.serviceId);
                }
                schedule();
            });
            source.addEventListener('incidents', () => {
                setLastEventAt(Date.now());
                pending.current.incidents = true;
                schedule();
            });
            source.addEventListener('heartbeat', () => setLastEventAt(Date.now()));
            source.onerror = () => {
                setMode('polling');
                source?.close();
                if (!closed) retry = window.setTimeout(connect, 15_000);
            };
        };
        connect();
        return () => {
            closed = true;
            source?.close();
            if (retry) window.clearTimeout(retry);
            if (pending.current.timer) window.clearTimeout(pending.current.timer);
        };
    }, [queryClient]);

    return <LiveContext.Provider value={{ mode, lastEventAt }}>{children}</LiveContext.Provider>;
}
