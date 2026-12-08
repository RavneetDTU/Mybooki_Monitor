import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, BarChart3, Boxes, Cloud, FileSearch, LayoutDashboard, ListTree, LogOut, ScrollText, Settings, Siren } from 'lucide-react';
import type { ReactNode } from 'react';
import { NavLink } from 'react-router';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import type { Overview } from '../lib/types';
import { StatusDot } from './ui';

const NAV = [
    { to: '/', label: 'Overview', icon: LayoutDashboard, end: true },
    { to: '/external', label: 'External Services', icon: Cloud },
    { to: '/internal', label: 'Internal Services', icon: Boxes },
    { to: '/features', label: 'Business Features', icon: ListTree },
    { to: '/inventory', label: 'API Inventory', icon: FileSearch },
    { to: '/incidents', label: 'Incidents', icon: Siren },
    { to: '/charts', label: 'Response & Uptime', icon: BarChart3 },
    { to: '/logs', label: 'Monitoring Logs', icon: ScrollText },
    { to: '/settings', label: 'Settings', icon: Settings },
];

export function Layout({ user, children }: { user: string; children: ReactNode }) {
    const queryClient = useQueryClient();
    const { mode } = useLive();
    const overview = useQuery({ queryKey: ['overview'], queryFn: () => api<Overview>('/api/overview') });
    const openIncidents = overview.data?.openIncidents ?? 0;

    const logout = async () => {
        await api('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
        queryClient.clear();
        queryClient.setQueryData(['me'], null);
    };

    return (
        <div className="flex h-full">
            <aside className="hidden w-60 shrink-0 flex-col bg-slate-900 text-slate-300 md:flex">
                <div className="flex items-center gap-2.5 px-5 py-5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-500/15">
                        <Activity className="h-5 w-5 text-emerald-400" />
                    </div>
                    <div>
                        <div className="text-sm font-semibold text-white">MyBooki Monitor</div>
                        <div className="text-[11px] text-slate-400">Service & API health</div>
                    </div>
                </div>
                <nav className="flex-1 space-y-0.5 px-3">
                    {NAV.map((item) => (
                        <NavLink
                            key={item.to}
                            to={item.to}
                            end={item.end}
                            className={({ isActive }) =>
                                `flex items-center gap-2.5 rounded-lg px-3 py-2 text-sm transition ${isActive ? 'bg-white/10 font-medium text-white' : 'hover:bg-white/5 hover:text-white'}`
                            }
                        >
                            <item.icon className="h-4 w-4" />
                            <span className="flex-1">{item.label}</span>
                            {item.to === '/incidents' && openIncidents > 0 && <span className="rounded-full bg-red-500 px-1.5 text-[11px] font-semibold text-white">{openIncidents}</span>}
                        </NavLink>
                    ))}
                </nav>
                <div className="border-t border-white/10 px-5 py-4 text-xs">
                    <div className="flex items-center gap-2">
                        <StatusDot status={mode === 'live' ? 'operational' : mode === 'polling' ? 'degraded' : 'unknown'} />
                        <span>{mode === 'live' ? 'Live updates connected' : mode === 'polling' ? 'Polling every 30 s' : 'Connecting…'}</span>
                    </div>
                    <div className="mt-3 flex items-center justify-between text-slate-400">
                        <span className="truncate">{user}</span>
                        <button type="button" onClick={logout} className="inline-flex items-center gap-1 hover:text-white" title="Sign out">
                            <LogOut className="h-3.5 w-3.5" /> Sign out
                        </button>
                    </div>
                </div>
            </aside>
            <div className="flex min-w-0 flex-1 flex-col">
                <nav className="flex gap-1 overflow-x-auto border-b border-slate-200 bg-white px-3 py-2 md:hidden">
                    {NAV.map((item) => (
                        <NavLink key={item.to} to={item.to} end={item.end} className={({ isActive }) => `whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs ${isActive ? 'bg-slate-900 text-white' : 'text-slate-600'}`}>
                            {item.label}
                        </NavLink>
                    ))}
                </nav>
                <main className="flex-1 overflow-y-auto">
                    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</div>
                </main>
            </div>
        </div>
    );
}
