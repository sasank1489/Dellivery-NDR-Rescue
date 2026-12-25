const STATE_STYLES: Record<string, string> = {
  open: 'bg-amber-50 text-amber-700 border-amber-200',
  opening_sent: 'bg-sky-50 text-sky-700 border-sky-200',
  awaiting_info: 'bg-blue-50 text-blue-700 border-blue-200',
  awaiting_confirmation: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  resolved_rescued: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  reattempt_confirmed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  address_update_confirmed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  prepaid_confirmed: 'bg-teal-50 text-teal-700 border-teal-200',
  resolved_rto: 'bg-rose-50 text-rose-700 border-rose-200',
  rto_initiated: 'bg-rose-50 text-rose-700 border-rose-200',
  opted_out: 'bg-slate-100 text-slate-700 border-slate-300',
  closed_politely: 'bg-slate-100 text-slate-600 border-slate-300',
  escalated: 'bg-orange-50 text-orange-700 border-orange-200',
};

export function StatusBadge({ value }: { value: string }) {
  const cls = STATE_STYLES[value] ?? 'bg-slate-100 text-slate-700 border-slate-200';
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize whitespace-nowrap ${cls}`}
    >
      {value.replace(/_/g, ' ')}
    </span>
  );
}
