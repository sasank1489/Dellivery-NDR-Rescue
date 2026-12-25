import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { apiFetch } from '../lib/api.ts';

interface DetailPayload {
  shipment: {
    awb: string;
    brand: string;
    reason_code: string;
    courier_remark: string | null;
    attempt_no: number;
    payment_mode: string;
    cod_amount: number;
    customer_name: string | null;
    customer_phone_masked: string | null;
    address_city: string | null;
    address_pincode: string | null;
    status: string;
  };
  timeline: Array<{
    id: string;
    event_type: string;
    actor: string;
    summary: string;
    created_at: string;
  }>;
  idempotency: Array<{
    key: string;
    action: string;
    status: string;
    attempts: number;
    updated_at: string;
  }>;
  messages: Array<{
    id: string;
    sender: string;
    body: string;
    created_at: string;
  }>;
}

export function ShipmentDetailPage({
  awb,
  onBack,
}: {
  awb: string;
  onBack: () => void;
}) {
  const [data, setData] = useState<DetailPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    apiFetch<DetailPayload>(`/api/ops/shipments/${encodeURIComponent(awb)}`)
      .then(setData)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load shipment'));
  }, [awb]);

  if (error) {
    return (
      <div className="space-y-4">
        <button onClick={onBack} className="inline-flex items-center gap-1 text-sm text-slate-600 hover:text-slate-900">
          <ArrowLeft className="w-4 h-4" /> Back to shipments
        </button>
        <div className="rounded-xl bg-rose-50 border border-rose-200 p-4 text-rose-700 text-sm">
          {error}
        </div>
      </div>
    );
  }

  if (!data) {
    return <div className="text-sm text-slate-500">Loading shipment timeline...</div>;
  }

  const s = data.shipment;

  return (
    <div className="space-y-6">
      <button
        onClick={onBack}
        className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"
      >
        <ArrowLeft className="w-4 h-4" /> Back to Shipments
      </button>

      <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h1 className="text-xl font-bold font-mono text-slate-900">{s.awb}</h1>
            <p className="text-sm text-slate-500">
              {s.brand} · Attempt #{s.attempt_no} · {s.reason_code}
            </p>
          </div>
          <StatusBadge value={s.status} />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm">
          <div>
            <div className="text-xs text-slate-500">Customer</div>
            <div className="font-medium">{s.customer_name || '—'}</div>
            <div className="text-xs text-slate-400">{s.customer_phone_masked}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">City / Pincode</div>
            <div className="font-medium">{s.address_city || '—'} ({s.address_pincode || '—'})</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Payment</div>
            <div className="font-medium">{s.payment_mode} · ₹{s.cod_amount}</div>
          </div>
          <div>
            <div className="text-xs text-slate-500">Courier Remark</div>
            <div className="font-medium">{s.courier_remark || '—'}</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-sm font-semibold mb-4">Persisted Shipment Timeline</h2>
          {data.timeline.length === 0 ? (
            <p className="text-sm text-slate-500">No timeline events recorded yet.</p>
          ) : (
            <ol className="space-y-3 border-l-2 border-emerald-200 pl-4">
              {data.timeline.map((ev) => (
                <li key={ev.id} className="relative">
                  <span className="absolute -left-[21px] top-1.5 h-2.5 w-2.5 rounded-full bg-emerald-500" />
                  <div className="text-xs text-slate-400">
                    {new Date(ev.created_at).toLocaleString()} · actor: {ev.actor}
                  </div>
                  <div className="text-sm font-medium text-slate-800">{ev.summary}</div>
                  <div className="text-[11px] font-mono text-slate-500">{ev.event_type}</div>
                </li>
              ))}
            </ol>
          )}
        </div>

        <div className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-sm font-semibold mb-4">Idempotency Audit Log</h2>
          {data.idempotency.length === 0 ? (
            <p className="text-sm text-slate-500">No TMS mutation calls executed yet.</p>
          ) : (
            <div className="space-y-2">
              {data.idempotency.map((k) => (
                <div key={k.key} className="rounded-lg border border-slate-200 p-3 text-xs">
                  <div className="flex justify-between font-medium">
                    <span className="uppercase">{k.action}</span>
                    <StatusBadge value={k.status} />
                  </div>
                  <div className="font-mono text-[10px] text-slate-500 mt-1 break-all">{k.key}</div>
                  <div className="text-slate-400 mt-1">Attempts: {k.attempts}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
