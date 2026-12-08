import { useQueryClient } from '@tanstack/react-query';
import { Activity, Loader2 } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../lib/api';

export function Login({ authConfigured }: { authConfigured: boolean }) {
    const queryClient = useQueryClient();
    const [username, setUsername] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        setError(null);
        try {
            const res = await api<{ user: string }>('/api/auth/login', { method: 'POST', body: { username, password } });
            queryClient.setQueryData(['me'], { user: res.user, authConfigured: true });
        } catch (err) {
            setError(err instanceof ApiError ? err.message : 'Sign-in failed');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="flex min-h-full items-center justify-center bg-slate-900 px-4">
            <form onSubmit={submit} className="w-full max-w-sm rounded-2xl bg-white p-8 shadow-xl">
                <div className="mb-6 flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900">
                        <Activity className="h-5 w-5 text-emerald-400" />
                    </div>
                    <div>
                        <h1 className="text-lg font-semibold text-slate-900">MyBooki Monitor</h1>
                        <p className="text-xs text-slate-500">Administrator sign-in</p>
                    </div>
                </div>
                {!authConfigured && (
                    <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                        Admin login is not configured on the server. Set <code>MONITOR_ADMIN_USERNAME</code> and <code>MONITOR_ADMIN_PASSWORD_HASH</code> (generate the hash with <code>npm run hash-password</code>).
                    </div>
                )}
                <label className="block text-sm font-medium text-slate-700">
                    Username
                    <input value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required className="mt-1 block w-full rounded-lg border-0 px-3 py-2 text-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-slate-600" />
                </label>
                <label className="mt-4 block text-sm font-medium text-slate-700">
                    Password
                    <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required className="mt-1 block w-full rounded-lg border-0 px-3 py-2 text-sm ring-1 ring-inset ring-slate-300 focus:ring-2 focus:ring-slate-600" />
                </label>
                {error && <p className="mt-3 text-sm text-red-600">{error}</p>}
                <button type="submit" disabled={busy} className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:bg-slate-400">
                    {busy && <Loader2 className="h-4 w-4 animate-spin" />} Sign in
                </button>
            </form>
        </div>
    );
}
