import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';

interface EvalRun {
  id: string;
  total_cases: number;
  passed_cases: number;
  accuracy: number;
  created_at: string;
  report: {
    failedCases?: number;
    evaluationMode?: string;
    executedAt?: string;
    byLanguage?: Record<string, { total: number; passed: number; accuracy: number }>;
    byReason?: Record<string, { total: number; passed: number; accuracy: number }>;
    failureCategories?: Record<string, number>;
    fieldCorrectness?: {
      structuredReattemptRate?: number;
      pincodeRejectionRate?: number;
      structuredSlotRate?: number;
    };
    aiUsage?: { calls: number; estimatedCostInr: number; provider?: string };
  };
}

export function AnalyticsPage() {
  const [runs, setRuns] = useState<EvalRun[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    apiFetch<{ data: EvalRun[] }>('/api/ops/analytics/evals')
      .then((r) => setRuns(r.data))
      .finally(() => setLoading(false));
  }, []);

  const latest = runs[0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Evaluations & Cost Analytics</h1>
        <p className="text-sm text-slate-500">
          Offline deterministic evaluations are kept separate from live production metrics.
        </p>
      </div>

      {loading ? (
        <div className="text-sm text-slate-500">Loading evaluation history...</div>
      ) : !latest ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3">
          <div className="text-lg font-semibold text-slate-800">No persisted eval runs in D1 yet</div>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Run <code>npm run eval</code> locally, then import the sanitized summary into local D1 with{' '}
            <code>npm run eval:import:local</code>.
          </p>
          <code className="inline-block bg-slate-900 text-emerald-300 px-4 py-2 rounded-lg text-xs">
            npm run eval; npm run eval:import:local
          </code>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-2.5 text-xs text-amber-900">
            <strong>Simulated deterministic evaluation:</strong> Imported from the supplied offline
            benchmark pack (separate from live production metrics). Evaluated at{' '}
            {new Date(latest.report.executedAt || latest.created_at).toLocaleString()}.
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">Overall Accuracy</div>
              <div className="text-3xl font-bold text-emerald-600 mt-1">
                {(latest.accuracy * 100).toFixed(1)}%
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {latest.passed_cases} passed · {latest.report.failedCases ?? latest.total_cases - latest.passed_cases} failed ({latest.total_cases} total)
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">Structured Field Accuracy</div>
              <div className="text-2xl font-bold text-slate-900 mt-1">
                {((latest.report.fieldCorrectness?.structuredReattemptRate ?? latest.report.fieldCorrectness?.structuredSlotRate ?? 0) * 100).toFixed(1)}%
              </div>
              <div className="text-xs text-slate-500 mt-1">
                Pincode rejection: {((latest.report.fieldCorrectness?.pincodeRejectionRate ?? 0) * 100).toFixed(1)}%
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">AI Calls (Eval Run)</div>
              <div className="text-3xl font-bold text-slate-900 mt-1">
                {latest.report.aiUsage?.calls ?? 0}
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {latest.report.aiUsage?.provider ?? 'deterministic_fast_path'}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">Estimated AI Cost</div>
              <div className="text-3xl font-bold text-slate-900 mt-1">
                ₹{(latest.report.aiUsage?.estimatedCostInr ?? 0).toFixed(2)}
              </div>
              <div className="text-xs text-slate-500 mt-1">Target: &lt; ₹10/rescued shipment</div>
            </div>
          </div>

          {latest.report.byLanguage && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h2 className="text-sm font-semibold mb-3">Accuracy by Language</h2>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {Object.entries(latest.report.byLanguage).map(([lang, stat]) => (
                  <div key={lang} className="rounded-lg border border-slate-200 p-3">
                    <div className="text-xs uppercase font-semibold text-slate-500">{lang}</div>
                    <div className="text-xl font-bold text-slate-900">
                      {(stat.accuracy * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {stat.passed}/{stat.total}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {latest.report.byReason && (
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <h2 className="text-sm font-semibold mb-3">Accuracy by NDR Failure Reason</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                {Object.entries(latest.report.byReason).map(([reason, stat]) => (
                  <div key={reason} className="rounded-lg border border-slate-200 p-3">
                    <div className="text-[11px] font-semibold text-slate-500 break-words">{reason}</div>
                    <div className="text-xl font-bold text-slate-900 mt-1">
                      {(stat.accuracy * 100).toFixed(1)}%
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {stat.passed}/{stat.total}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
