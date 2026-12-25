import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { apiFetch } from '../lib/api.ts';

interface ShipmentRow {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  attempt_no: number;
  payment_mode: string;
  cod_amount: number;
  customer_name: string | null;
  address_city: string | null;
  address_pincode: string | null;
  status: string;
  conversation_language: string | null;
  human_takeover: number;
}

interface PaginationMeta {
  page: number;
  page_size: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

export function ShipmentsPage({
  onOpenShipment,
  refreshTick,
}: {
  onOpenShipment: (awb: string) => void;
  refreshTick: number;
}) {
  const [rows, setRows] = useState<ShipmentRow[]>([]);
  const [pagination, setPagination] = useState<PaginationMeta | null>(null);
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [appliedQ, setAppliedQ] = useState('');
  const [status, setStatus] = useState('');
  const [reason, setReason] = useState('');
  const [language, setLanguage] = useState('');
  const [brand, setBrand] = useState('');
  const [appliedBrand, setAppliedBrand] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function load(targetPage = page) {
    setLoading(true);
    try {
      const params = new URLSearchParams({ page: String(targetPage), page_size: '25' });
      if (appliedQ) params.set('q', appliedQ);
      if (status) params.set('status', status);
      if (reason) params.set('reason', reason);
      if (language) params.set('language', language);
      if (appliedBrand) params.set('brand', appliedBrand);
      const res = await apiFetch<{ data: ShipmentRow[]; pagination?: PaginationMeta }>(
        `/api/ops/shipments?${params}`
      );
      setRows(res.data);
      setPagination(res.pagination ?? null);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load shipments');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load(page);
  }, [page, appliedQ, status, reason, language, appliedBrand, refreshTick]);

  function applyFilters() {
    setPage(1);
    setAppliedQ(q.trim());
    setAppliedBrand(brand.trim());
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Shipments</h1>
          <p className="text-sm text-slate-500">
            Search and filter NDR shipments by status, brand, failure reason, and language.
          </p>
        </div>
        {pagination && (
          <span className="text-xs font-medium text-slate-600 bg-slate-100 border border-slate-200 px-3 py-1 rounded-full">
            {pagination.total} total shipment{pagination.total === 1 ? '' : 's'}
          </span>
        )}
      </div>

      <div className="bg-white rounded-xl border border-slate-200 p-4 shadow-sm flex flex-wrap gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
            placeholder="Search AWB, customer, or city..."
            className="w-full pl-9 pr-3 py-2 text-sm border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:outline-none"
          />
        </div>
        <select
          value={status}
          onChange={(e) => { setStatus(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Statuses</option>
          <option value="open">Open</option>
          <option value="reattempt_confirmed">Reattempt Confirmed</option>
          <option value="address_update_confirmed">Address Updated</option>
          <option value="prepaid_confirmed">Prepaid Confirmed</option>
          <option value="rto_initiated">RTO Initiated</option>
          <option value="opted_out">Opted Out</option>
        </select>
        <select
          value={reason}
          onChange={(e) => { setReason(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Reasons</option>
          <option value="CUSTOMER_NOT_REACHABLE">Not Reachable</option>
          <option value="ADDRESS_ISSUE">Address Issue</option>
          <option value="FUTURE_DELIVERY_REQUESTED">Future Delivery</option>
          <option value="CUSTOMER_REFUSED">Refused</option>
          <option value="COD_NOT_READY">COD Not Ready</option>
        </select>
        <select
          value={language}
          onChange={(e) => { setLanguage(e.target.value); setPage(1); }}
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
        >
          <option value="">All Languages</option>
          <option value="en">English</option>
          <option value="hinglish">Hinglish</option>
          <option value="hi">Hindi</option>
          <option value="ta">Tamil</option>
        </select>
        <input
          value={brand}
          onChange={(e) => setBrand(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && applyFilters()}
          placeholder="Brand filter"
          className="px-3 py-2 text-sm border border-slate-300 rounded-lg w-36"
        />
        <button
          onClick={applyFilters}
          className="px-4 py-2 text-sm font-medium bg-emerald-600 text-white rounded-lg hover:bg-emerald-500"
        >
          Apply
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 text-sm">
          {error}
        </div>
      )}

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-x-auto">
        <table className="w-full text-sm text-left">
          <thead className="bg-slate-50 text-xs uppercase text-slate-500 border-b border-slate-200">
            <tr>
              <th className="px-4 py-3">AWB</th>
              <th className="px-4 py-3">Brand</th>
              <th className="px-4 py-3">Reason</th>
              <th className="px-4 py-3">Customer / City</th>
              <th className="px-4 py-3">Lang</th>
              <th className="px-4 py-3">Payment</th>
              <th className="px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                  Loading shipments...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-slate-500">
                  No shipments match the current filters.
                </td>
              </tr>
            ) : (
              rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => onOpenShipment(r.awb)}
                  className="hover:bg-emerald-50/50 cursor-pointer transition-colors"
                >
                  <td className="px-4 py-3 font-mono font-medium text-emerald-700">{r.awb}</td>
                  <td className="px-4 py-3">{r.brand}</td>
                  <td className="px-4 py-3 text-xs text-slate-600">{r.reason_code}</td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-slate-800">{r.customer_name || 'Customer'}</div>
                    <div className="text-xs text-slate-500">
                      {r.address_city} {r.address_pincode ? `(${r.address_pincode})` : ''}
                    </div>
                  </td>
                  <td className="px-4 py-3 uppercase text-xs font-medium">
                    {r.conversation_language || 'en'}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-xs uppercase">{r.payment_mode}</div>
                    <div className="text-xs text-slate-500">₹{r.cod_amount}</div>
                  </td>
                  <td className="px-4 py-3">
                    <StatusBadge value={r.status} />
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>

        {pagination && pagination.total_pages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 flex items-center justify-between text-xs text-slate-600">
            <button
              disabled={!pagination.has_prev || loading}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
            >
              <ChevronLeft className="w-3.5 h-3.5" /> Previous
            </button>
            <span>
              Page {pagination.page} of {pagination.total_pages} ({pagination.total} records)
            </span>
            <button
              disabled={!pagination.has_next || loading}
              onClick={() => setPage((p) => p + 1)}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white disabled:opacity-40"
            >
              Next <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
