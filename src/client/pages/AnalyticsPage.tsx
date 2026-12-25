import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api.ts';

interface EvalRun {
  id: string;
  total_cases: number;
  passed_cases: number;
  accuracy: number;
  created_at: string;
  report: {
    byLanguage?: Record<string, { total: number; passed: number; accuracy: number }>;
    byReason?: Record<string, { total: number; passed: number; accuracy: number }>;
    failureCategories?: Record<string, number>;
    fieldCorrectness?: { pincodeRejectionRate?: number; structuredSlotRate?: number };
    aiUsage?: { calls: number; estimatedCostInr: number };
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
          Run the repeatable 300-conversation harness locally with <code>npm run eval</code>.
        </p>
      </div>

      {loading ? (
        <div className="text-sm text-slate-500">Loading evaluation history...</div>
      ) : !latest ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center space-y-3">
          <div className="text-lg font-semibold text-slate-800">No persisted eval runs in D1 yet</div>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Execute the full 300-conversation evaluation harness from PowerShell. Results are written
            to <code>eval-report.json</code> (gitignored) and documented in <code>docs/testing.md</code>.
          </p>
          <code className="inline-block bg-slate-900 text-emerald-300 px-4 py-2 rounded-lg text-xs">
            npm run eval
          </code>
        </div>
      ) : (
        <div className="space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">Latest Overall Accuracy</div>
              <div className="text-3xl font-bold text-emerald-600 mt-1">
                {(latest.accuracy * 100).toFixed(1)}%
              </div>
              <div className="text-xs text-slate-500 mt-1">
                {latest.passed_cases} / {latest.total_cases} conversations passed
              </div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">AI Calls (Eval Run)</div>
              <div className="text-3xl font-bold text-slate-900 mt-1">
                {latest.report.aiUsage?.calls ?? 0}
              </div>
              <div className="text-xs text-slate-500 mt-1">Deterministic fast-path saves free tier</div>
            </div>
            <div className="bg-white rounded-xl border border-slate-200 p-5">
              <div className="text-xs text-slate-500">Estimated Cost</div>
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
        </div>
      )}
    </div>
  );
}
