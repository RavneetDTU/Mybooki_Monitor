import { AlertTriangle, CheckCircle2, CircleDashed, CircleOff, Clock, KeyRound, Loader2, Settings2, XCircle } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Status } from '../lib/types';

export const STATUS_META: Record<Status, { label: string; dot: string; badge: string; icon: typeof CheckCircle2 }> = {
    operational: { label: 'Operational', dot: 'bg-emerald-500', badge: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20', icon: CheckCircle2 },
    degraded: { label: 'Degraded', dot: 'bg-amber-500', badge: 'bg-amber-50 text-amber-800 ring-amber-600/25', icon: AlertTriangle },
    down: { label: 'Down', dot: 'bg-red-500', badge: 'bg-red-50 text-red-700 ring-red-600/20', icon: XCircle },
    auth_failed: { label: 'Authentication Failed', dot: 'bg-fuchsia-500', badge: 'bg-fuchsia-50 text-fuchsia-700 ring-fuchsia-600/20', icon: KeyRound },
    not_configured: { label: 'Not Configured', dot: 'bg-slate-400', badge: 'bg-slate-100 text-slate-600 ring-slate-500/20', icon: Settings2 },
    disabled: { label: 'Disabled', dot: 'bg-zinc-300', badge: 'bg-zinc-100 text-zinc-500 ring-zinc-400/20', icon: CircleOff },
    unknown: { label: 'Unknown', dot: 'bg-slate-300', badge: 'bg-slate-50 text-slate-500 ring-slate-400/20', icon: CircleDashed },
    stale: { label: 'Stale', dot: 'bg-orange-400', badge: 'bg-orange-50 text-orange-700 ring-orange-600/20', icon: Clock },
};

export function StatusBadge({ status, size = 'sm' }: { status: Status | null | undefined; size?: 'sm' | 'md' }) {
    const meta = STATUS_META[status ?? 'unknown'] ?? STATUS_META.unknown;
    const Icon = meta.icon;
    return (
        <span className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full font-medium ring-1 ring-inset ${meta.badge} ${size === 'md' ? 'px-3 py-1 text-sm' : 'px-2 py-0.5 text-xs'}`}>
            <Icon className={size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5'} aria-hidden />
            {meta.label}
        </span>
    );
}

export function StatusDot({ status, pulse }: { status: Status; pulse?: boolean }) {
    const meta = STATUS_META[status] ?? STATUS_META.unknown;
    return (
        <span className="relative inline-flex h-2.5 w-2.5 shrink-0">
            {pulse && (status === 'down' || status === 'auth_failed') && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${meta.dot}`} />}
            <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${meta.dot}`} title={meta.label} />
        </span>
    );
}

export function Card({ title, actions, children, className = '', padded = true }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string; padded?: boolean }) {
    return (
        <section className={`rounded-xl border border-slate-200 bg-white shadow-sm ${className}`}>
            {(title || actions) && (
                <header className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-3.5">
                    <h2 className="text-sm font-semibold text-slate-800">{title}</h2>
                    {actions}
                </header>
            )}
            <div className={padded ? 'p-5' : ''}>{children}</div>
        </section>
    );
}

export function Stat({ label, value, hint, tone = 'default' }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'default' | 'good' | 'bad' | 'warn' }) {
    const toneClass = { default: 'text-slate-900', good: 'text-emerald-600', bad: 'text-red-600', warn: 'text-amber-600' }[tone];
    return (
        <div className="rounded-xl border border-slate-200 bg-white px-5 py-4 shadow-sm">
            <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
            <div className={`tabular mt-1.5 text-2xl font-semibold ${toneClass}`}>{value}</div>
            {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
        </div>
    );
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
    return (
        <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
            <div>
                <h1 className="text-xl font-semibold tracking-tight text-slate-900">{title}</h1>
                {description && <p className="mt-1 max-w-3xl text-sm text-slate-500">{description}</p>}
            </div>
            {actions && <div className="flex items-center gap-2">{actions}</div>}
        </div>
    );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50/50 px-6 py-10 text-center">
            <div className="text-sm font-medium text-slate-700">{title}</div>
            {children && <div className="mx-auto mt-1 max-w-lg text-sm text-slate-500">{children}</div>}
        </div>
    );
}

export function Loading({ label = 'Loading…' }: { label?: string }) {
    return (
        <div className="flex items-center gap-2 py-10 text-sm text-slate-500">
            <Loader2 className="h-4 w-4 animate-spin" /> {label}
        </div>
    );
}

export function ErrorNote({ error }: { error: unknown }) {
    return <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{error instanceof Error ? error.message : 'Something went wrong'}</div>;
}

export function Pill({ children, tone = 'slate' }: { children: ReactNode; tone?: 'slate' | 'blue' | 'violet' | 'amber' | 'red' | 'emerald' }) {
    const tones = {
        slate: 'bg-slate-100 text-slate-700',
        blue: 'bg-sky-50 text-sky-700',
        violet: 'bg-violet-50 text-violet-700',
        amber: 'bg-amber-50 text-amber-800',
        red: 'bg-red-50 text-red-700',
        emerald: 'bg-emerald-50 text-emerald-700',
    };
    return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}

export function CriticalityPill({ value }: { value: string }) {
    const tone = value === 'P0' ? 'red' : value === 'P1' ? 'amber' : value === 'P2' ? 'blue' : 'slate';
    return <Pill tone={tone}>{value}</Pill>;
}

export function Button({
    children,
    onClick,
    variant = 'primary',
    disabled,
    type = 'button',
    title,
}: {
    children: ReactNode;
    onClick?: () => void;
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    disabled?: boolean;
    type?: 'button' | 'submit';
    title?: string;
}) {
    const styles = {
        primary: 'bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-300',
        secondary: 'bg-white text-slate-700 ring-1 ring-inset ring-slate-300 hover:bg-slate-50 disabled:text-slate-400',
        ghost: 'text-slate-600 hover:bg-slate-100 disabled:text-slate-300',
        danger: 'bg-red-600 text-white hover:bg-red-500 disabled:bg-red-300',
    };
    return (
        <button type={type} title={title} onClick={onClick} disabled={disabled} className={`inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed ${styles[variant]}`}>
            {children}
        </button>
    );
}

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
    return (
        <div className="inline-flex rounded-lg bg-slate-100 p-0.5">
            {options.map((option) => (
                <button
                    key={option.value}
                    type="button"
                    onClick={() => onChange(option.value)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition ${value === option.value ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-800'}`}
                >
                    {option.label}
                </button>
            ))}
        </div>
    );
}

export function Select({ value, onChange, children, label }: { value: string; onChange: (v: string) => void; children: ReactNode; label: string }) {
    return (
        <label className="inline-flex items-center gap-2 text-xs text-slate-500">
            <span className="sr-only">{label}</span>
            <select value={value} onChange={(e) => onChange(e.target.value)} className="rounded-lg border-0 bg-white py-1.5 pl-2.5 pr-8 text-sm text-slate-800 ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-slate-500">
                {children}
            </select>
        </label>
    );
}
