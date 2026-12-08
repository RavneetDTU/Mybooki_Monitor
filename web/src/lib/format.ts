export function relativeTime(ms: number | null | undefined, now = Date.now()) {
    if (!ms) return '—';
    const diff = Math.round((now - ms) / 1000);
    const abs = Math.abs(diff);
    const suffix = diff >= 0 ? 'ago' : 'from now';
    if (abs < 5) return 'just now';
    if (abs < 60) return `${abs}s ${suffix}`;
    if (abs < 3600) return `${Math.round(abs / 60)}m ${suffix}`;
    if (abs < 86400) return `${Math.round(abs / 3600)}h ${suffix}`;
    return `${Math.round(abs / 86400)}d ${suffix}`;
}

export function dateTime(ms: number | null | undefined) {
    if (!ms) return '—';
    return new Date(ms).toLocaleString(undefined, { year: 'numeric', month: 'short', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function percent(value: number | null | undefined, digits = 2) {
    if (value == null) return '—';
    return `${(value * 100).toFixed(digits)}%`;
}

export function ms(value: number | null | undefined) {
    if (value == null) return '—';
    return value >= 1000 ? `${(value / 1000).toFixed(2)} s` : `${Math.round(value)} ms`;
}

export function interval(sec: number) {
    if (sec < 60) return `${sec}s`;
    if (sec < 3600) return `${Math.round(sec / 60)} min`;
    return `${+(sec / 3600).toFixed(1)} h`;
}

export function duration(msValue: number) {
    const minutes = Math.floor(msValue / 60000);
    if (minutes < 1) return '<1 min';
    if (minutes < 60) return `${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 48) return `${hours} h ${minutes % 60} min`;
    return `${Math.floor(hours / 24)} d ${hours % 24} h`;
}

export function number(value: number) {
    return Math.round(value).toLocaleString();
}

export const STRATEGY_LABEL: Record<string, string> = {
    direct: 'Direct automated check',
    indirect: 'Indirect dependency check',
    synthetic: 'Controlled synthetic test',
    passive: 'Passive monitoring',
    manual: 'Manual test required',
    not_configured: 'Not configured',
    not_implemented: 'Not implemented',
};
