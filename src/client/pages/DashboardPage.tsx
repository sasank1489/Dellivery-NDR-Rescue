import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  IndianRupee,
  MessageSquare,
  ShieldBan,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

interface DashboardData {
  mode: string;
  updatedAt?: string;
  cached?: boolean;
  stale?: boolean;
  sync: {
    next_page: number;
    last_polled_at: string | null;
    last_ndr_count: number;
    last_error: string | null;
  } | null;
  metrics: {
    totalNdrs: number;
    contactedCustomers: number;
    resolvedConversations: number;
    rescuedActions: number;
    confirmedDeliveries: number;
    rescuedPercentage: number;
    medianTimeToResolveMinutes: number | null;
    pendingCases: number;
    humanEscalations: number;
    optOuts: number;
    rtoConfirmed: number;
    estimatedAvoidedRtoCostInr: number;
    totalAiCostInr: number;
    aiCallsCount: number;
    aiCostPerRescuedInr: number;
    reasonDistribution: Array<{ reason_code: string; count: number }>;
    languageDistribution: Array<{ language: string; count: number }>;
  };
}

// 60s refresh protects Cloudflare D1 free-tier quota (vs 15s previously = 4x fewer requests)
const AUTO_REFRESH_INTERVAL_MS = 60_000;

export function DashboardPage({ refreshTick }: { refreshTick: number }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [quotaPaused, setQuotaPaused] = useState(false);
  const inFlightRef = useRef(false);

  async function load(manual = false) {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    try {
      const res = await apiFetch<DashboardData>('/api/ops/dashboard');
      setData(res);
      setError(null);
      setQuotaPaused(Boolean(res.stale));
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to load dashboard';
      setError(msg);
      if (/quota|503|daily reset|free-tier/i.test(msg)) {
        setQuotaPaused(true);
      }
      if (manual) setLoading(false);
    } finally {
      inFlightRef.current = false;
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [refreshTick]);

  useEffect(() => {
    if (quotaPaused) return;
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      void load();
    }, AUTO_REFRESH_INTERVAL_MS);

    const onVisibility = () => {
      if (!document.hidden && !quotaPaused) {
        void load();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [quotaPaused]);

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-8 w-56 bg-slate-200 rounded animate-pulse" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <div key={i} className="h-24 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 text-amber-900">
        <div className="font-semibold mb-1">
          {quotaPaused ? 'Service temporarily unavailable (D1 daily quota reached)' : 'Could not load dashboard metrics'}
        </div>
        <p className="text-sm mb-3">{error}</p>
        <button
          onClick={() => {
            setQuotaPaused(false);
            void load(true);
          }}
          className="px-3 py-1.5 rounded-lg bg-amber-700 text-white text-xs font-medium hover:bg-amber-600"
        >
          Retry
        </button>
      </div>
    );
  }

  if (!data) return null;

  const m = data.metrics;
  const maxReason = Math.max(1, ...m.reasonDistribution.map((r) => r.count));

  const cards = [
    { label: 'Total NDRs', value: m.totalNdrs, icon: <MessageSquare className="w-4 h-4 text-slate-600" /> },
    { label: 'Contacted Customers', value: m.contactedCustomers, icon: <TrendingUp className="w-4 h-4 text-sky-600" /> },
    { label: 'Resolved Conversations', value: m.resolvedConversations, icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" /> },
    {
      label: 'Rescue Action Rate',
      value: `${m.rescuedPercentage}%`,
      sub: `${m.rescuedActions} rescue actions · ${m.confirmedDeliveries} delivered`,
      icon: <TrendingUp className="w-4 h-4 text-emerald-600" />,
    },
    {
      label: 'Median Time to Resolve',
      value: m.medianTimeToResolveMinutes !== null ? `${m.medianTimeToResolveMinutes} min` : '—',
      icon: <Clock className="w-4 h-4 text-indigo-600" />,
    },
    { label: 'Pending Cases', value: m.pendingCases, icon: <Clock className="w-4 h-4 text-amber-600" /> },
    { label: 'Human Escalations', value: m.humanEscalations, icon: <AlertTriangle className="w-4 h-4 text-orange-600" /> },
    { label: 'STOP Opt-outs', value: m.optOuts, icon: <ShieldBan className="w-4 h-4 text-slate-600" /> },
    {
      label: 'Est. Avoided RTO Cost',
      value: `₹${m.estimatedAvoidedRtoCostInr.toLocaleString('en-IN')}`,
      sub: '₹175/shipment avg · rescue action estimate',
      icon: <IndianRupee className="w-4 h-4 text-emerald-700" />,
    },
    {
      label: 'AI Cost / Rescued',
      value: `₹${m.aiCostPerRescuedInr.toFixed(2)}`,
      sub: `${m.aiCallsCount} Workers AI calls (free tier)`,
      icon: <Sparkles className="w-4 h-4 text-violet-600" />,
    },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Operations Dashboard</h1>
          <p className="text-sm text-slate-500">
            Real metrics from persisted D1 events. Auto-refreshes every 60s when tab is active
            {data.updatedAt ? ` · updated ${new Date(data.updatedAt).toLocaleTimeString()}` : ''}.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs">
          <span className="px-2.5 py-1 rounded-full bg-slate-200 text-slate-700 font-medium uppercase">
            TMS: {data.mode}
          </span>
          {data.sync?.last_polled_at && (
            <span className="px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
              Last poll: {new Date(data.sync.last_polled_at).toLocaleTimeString()}
            </span>
          )}
        </div>
      </div>

      {data.stale && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-900">
          <strong>Showing cached snapshot (stale data):</strong> D1 free-tier daily quota was
          reached. Automatic polling is paused until the daily UTC reset.
        </div>
      )}

      {data.sync?.last_error && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-sm text-amber-800">
          Last sync warning: {data.sync.last_error}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        {cards.map((c) => (
          <div
            key={c.label}
            className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-col justify-between"
          >
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-medium text-slate-500">{c.label}</span>
              {c.icon}
            </div>
            <div className="text-2xl font-bold text-slate-900">{c.value}</div>
            {c.sub && <div className="text-[11px] text-slate-500 mt-1">{c.sub}</div>}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">Failure Reason Distribution</h2>
          {m.reasonDistribution.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">
              No NDR events yet. Click <strong>Poll NDRs Now</strong> in the sidebar to ingest open NDRs.
            </p>
          ) : (
            <div className="space-y-3">
              {m.reasonDistribution.map((r) => {
                const pct = Math.round((r.count / maxReason) * 100);
                return (
                  <div key={r.reason_code}>
                    <div className="flex justify-between text-xs mb-1">
                      <span className="font-medium text-slate-700">{r.reason_code}</span>
                      <span className="text-slate-500">{r.count}</span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-emerald-500"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900 mb-4">Language Distribution</h2>
          {m.languageDistribution.length === 0 ? (
            <p className="text-sm text-slate-500 py-8 text-center">No active conversations yet.</p>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              {m.languageDistribution.map((l) => (
                <div
                  key={l.language}
                  className="rounded-lg border border-slate-200 bg-slate-50 p-3 flex items-center justify-between"
                >
                  <span className="text-sm font-medium uppercase text-slate-700">{l.language}</span>
                  <span className="text-lg font-bold text-slate-900">{l.count}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="rounded-xl bg-sky-50 border border-sky-200 p-4 text-xs text-sky-900">
        <strong>Accounting note:</strong> This console clearly separates{' '}
        <em>rescue actions confirmed in TMS</em> ({m.rescuedActions}) from{' '}
        <em>confirmed physical deliveries</em> ({m.confirmedDeliveries}). Estimated avoided RTO
        savings use ₹175 average two-way freight from the client brief and are not fabricated delivery outcomes.
      </div>
    </div>
  );
}
