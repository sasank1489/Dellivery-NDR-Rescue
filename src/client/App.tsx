import { useEffect, useState } from 'react';
import { Layout, type NavRoute } from './components/Layout.tsx';
import { apiFetch, setToken } from './lib/api.ts';
import { AnalyticsPage } from './pages/AnalyticsPage.tsx';
import { BrandsPage } from './pages/BrandsPage.tsx';
import { CustomerChatPage } from './pages/CustomerChatPage.tsx';
import { DashboardPage } from './pages/DashboardPage.tsx';
import { InboxPage } from './pages/InboxPage.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { ShipmentDetailPage } from './pages/ShipmentDetailPage.tsx';
import { ShipmentsPage } from './pages/ShipmentsPage.tsx';

export function App() {
  const [authChecked, setAuthChecked] = useState(false);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [route, setRoute] = useState<NavRoute>('dashboard');
  const [selectedAwb, setSelectedAwb] = useState<string>('');
  const [syncing, setSyncing] = useState(false);
  const [refreshTick, setRefreshTick] = useState(0);

  useEffect(() => {
    apiFetch<{ authenticated: boolean; user?: { email: string } }>('/api/auth/me')
      .then((res) => {
        if (res.authenticated && res.user) {
          setUserEmail(res.user.email);
        }
      })
      .catch(() => setUserEmail(null))
      .finally(() => setAuthChecked(true));
  }, []);

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => undefined);
    setToken(null);
    setUserEmail(null);
  }

  async function handleSync() {
    setSyncing(true);
    try {
      await apiFetch('/api/ops/sync', { method: 'POST' });
      setRefreshTick((t) => t + 1);
    } finally {
      setSyncing(false);
    }
  }

  if (!authChecked) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Loading Dellivery NDR Rescue...
      </div>
    );
  }

  if (!userEmail) {
    return <LoginPage onSuccess={(email) => setUserEmail(email)} />;
  }

  return (
    <Layout
      active={route}
      onNavigate={setRoute}
      onLogout={() => void handleLogout()}
      onSync={() => void handleSync()}
      syncing={syncing}
      userEmail={userEmail}
    >
      {route === 'dashboard' && <DashboardPage refreshTick={refreshTick} />}
      {route === 'shipments' && (
        <ShipmentsPage
          refreshTick={refreshTick}
          onOpenShipment={(awb) => {
            setSelectedAwb(awb);
            setRoute('shipment-detail');
          }}
        />
      )}
      {route === 'shipment-detail' && (
        <ShipmentDetailPage awb={selectedAwb} onBack={() => setRoute('shipments')} />
      )}
      {route === 'inbox' && <InboxPage refreshTick={refreshTick} />}
      {route === 'chat' && <CustomerChatPage refreshTick={refreshTick} />}
      {route === 'analytics' && <AnalyticsPage />}
      {route === 'brands' && <BrandsPage />}
    </Layout>
  );
}
