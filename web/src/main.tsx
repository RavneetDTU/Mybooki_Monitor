import { QueryCache, QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Route, Routes } from 'react-router';
import { Layout } from './components/Layout';
import { Loading } from './components/ui';
import { api, ApiError, setUnauthorizedHandler } from './lib/api';
import { LiveProvider } from './lib/live';
import { Charts } from './pages/Charts';
import { Features } from './pages/Features';
import { Incidents } from './pages/Incidents';
import { Inventory } from './pages/Inventory';
import { Login } from './pages/Login';
import { Logs } from './pages/Logs';
import { Overview } from './pages/Overview';
import { ServiceDetail } from './pages/ServiceDetail';
import { Services } from './pages/Services';
import { Settings } from './pages/Settings';
import './index.css';

const queryClient = new QueryClient({
    queryCache: new QueryCache(),
    defaultOptions: {
        queries: {
            staleTime: 10_000,
            retry: (count, error) => !(error instanceof ApiError && [401, 403, 404].includes(error.status)) && count < 2,
            refetchOnWindowFocus: true,
        },
    },
});

setUnauthorizedHandler(() => queryClient.setQueryData(['me'], null));

type Me = { user: string; authConfigured: boolean } | null;

function App() {
    const me = useQuery({
        queryKey: ['me'],
        queryFn: async (): Promise<Me> => {
            try {
                return await api<{ user: string; authConfigured: boolean }>('/api/auth/me');
            } catch (error) {
                if (error instanceof ApiError && error.status === 401) return null;
                throw error;
            }
        },
        staleTime: Infinity,
    });
    const authConfigured = useQuery({
        queryKey: ['auth-configured'],
        enabled: me.data === null,
        queryFn: async () => {
            const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
            const body = (await res.json().catch(() => ({}))) as { authConfigured?: boolean };
            return body.authConfigured !== false;
        },
    });

    if (me.isLoading) return <Loading label="Connecting to monitor…" />;
    if (!me.data) return <Login authConfigured={authConfigured.data ?? true} />;

    return (
        <LiveProvider>
            <Layout user={me.data.user}>
                <Routes>
                    <Route path="/" element={<Overview />} />
                    <Route path="/external" element={<Services category="external" />} />
                    <Route path="/internal" element={<Services category="internal" />} />
                    <Route path="/services/:id" element={<ServiceDetail />} />
                    <Route path="/features" element={<Features />} />
                    <Route path="/inventory" element={<Inventory />} />
                    <Route path="/incidents" element={<Incidents />} />
                    <Route path="/charts" element={<Charts />} />
                    <Route path="/logs" element={<Logs />} />
                    <Route path="/settings" element={<Settings />} />
                    <Route path="*" element={<div className="text-sm text-slate-500">Page not found.</div>} />
                </Routes>
            </Layout>
        </LiveProvider>
    );
}

createRoot(document.getElementById('root')!).render(
    <StrictMode>
        <QueryClientProvider client={queryClient}>
            <BrowserRouter>
                <App />
            </BrowserRouter>
        </QueryClientProvider>
    </StrictMode>,
);
