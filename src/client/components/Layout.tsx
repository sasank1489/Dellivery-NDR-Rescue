import React, { useState } from 'react';
import {
  BarChart3,
  Inbox,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquare,
  Package,
  RefreshCw,
  Settings,
  X,
} from 'lucide-react';

export type NavRoute =
  | 'dashboard'
  | 'shipments'
  | 'shipment-detail'
  | 'inbox'
  | 'chat'
  | 'analytics'
  | 'brands';

interface LayoutProps {
  active: NavRoute;
  onNavigate: (route: NavRoute) => void;
  onLogout: () => void;
  onSync: () => void;
  syncing: boolean;
  userEmail: string;
  children: React.ReactNode;
}

const NAV_ITEMS: Array<{ id: NavRoute; label: string; icon: React.ReactNode }> = [
  { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="w-4 h-4" /> },
  { id: 'shipments', label: 'Shipments', icon: <Package className="w-4 h-4" /> },
  { id: 'inbox', label: 'Inbox & Takeover', icon: <Inbox className="w-4 h-4" /> },
  { id: 'chat', label: 'Customer Chat', icon: <MessageSquare className="w-4 h-4" /> },
  { id: 'analytics', label: 'Evals & Analytics', icon: <BarChart3 className="w-4 h-4" /> },
  { id: 'brands', label: 'Brand Config', icon: <Settings className="w-4 h-4" /> },
];

export function Layout({
  active,
  onNavigate,
  onLogout,
  onSync,
  syncing,
  userEmail,
  children,
}: LayoutProps) {
  const [mobileOpen, setMobileOpen] = useState(false);

  const navContent = (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100">
      <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
        <div>
          <div className="text-base font-bold tracking-tight text-white flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-emerald-500 text-xs font-black text-slate-950">
              D
            </span>
            Dellivery Rescue
          </div>
          <div className="text-[11px] text-slate-400 mt-0.5">NDR Ops Console</div>
        </div>
        <button
          className="lg:hidden text-slate-400 hover:text-white"
          onClick={() => setMobileOpen(false)}
          aria-label="Close navigation"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 px-3 py-4 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const isActive =
            active === item.id || (item.id === 'shipments' && active === 'shipment-detail');
          return (
            <button
              key={item.id}
              onClick={() => {
                onNavigate(item.id);
                setMobileOpen(false);
              }}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${
                isActive
                  ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                  : 'text-slate-300 hover:bg-slate-800 hover:text-white border border-transparent'
              }`}
            >
              {item.icon}
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="p-4 border-t border-slate-800 space-y-3">
        <button
          onClick={onSync}
          disabled={syncing}
          className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white transition-colors"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
          {syncing ? 'Syncing TMS...' : 'Poll NDRs Now'}
        </button>
        <div className="flex items-center justify-between text-xs text-slate-400 px-1">
          <span className="truncate max-w-[145px]" title={userEmail}>
            {userEmail}
          </span>
          <button
            onClick={onLogout}
            className="text-slate-400 hover:text-rose-400 flex items-center gap-1"
            title="Sign out"
          >
            <LogOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-slate-50">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-60 shrink-0 sticky top-0 h-screen">{navContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 h-full">{navContent}</div>
          <div className="flex-1 bg-slate-900/50" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="lg:hidden sticky top-0 z-30 bg-white border-b border-slate-200 px-4 py-3 flex items-center justify-between">
          <button
            onClick={() => setMobileOpen(true)}
            className="p-1.5 rounded-md hover:bg-slate-100"
            aria-label="Open navigation"
          >
            <Menu className="w-5 h-5" />
          </button>
          <span className="font-semibold text-sm">Dellivery NDR Rescue</span>
          <button
            onClick={onSync}
            disabled={syncing}
            className="p-1.5 rounded-md text-emerald-700 hover:bg-emerald-50"
            aria-label="Poll NDRs"
          >
            <RefreshCw className={`w-4 h-4 ${syncing ? 'animate-spin' : ''}`} />
          </button>
        </header>

        <main className="flex-1 p-4 md:p-6 max-w-7xl w-full mx-auto">{children}</main>
      </div>
    </div>
  );
}
