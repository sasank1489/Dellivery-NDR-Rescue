import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import type { ActionType, BrandConfig, Language } from '../../shared/types.ts';

const ALL_LANGS: Language[] = ['en', 'hi', 'hinglish', 'ta'];
const ALL_ACTIONS: ActionType[] = ['reattempt', 'address_update', 'prepaid', 'rto', 'opt_out'];

export function BrandsPage() {
  const [brands, setBrands] = useState<BrandConfig[]>([]);
  const [saving, setSaving] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function load() {
    const res = await apiFetch<{ data: BrandConfig[] }>('/api/ops/brands');
    setBrands(res.data);
  }

  useEffect(() => {
    void load();
  }, []);

  async function saveBrand(b: BrandConfig) {
    setSaving(b.name);
    setMessage(null);
    try {
      await apiFetch(`/api/ops/brands/${encodeURIComponent(b.name)}`, {
        method: 'PUT',
        body: JSON.stringify({
          tone: b.tone,
          allowed_languages: b.allowed_languages,
          allowed_actions: b.allowed_actions,
          avg_rto_cost_inr: b.avg_rto_cost_inr,
        }),
      });
      setMessage(`Saved configuration for ${b.name}`);
    } finally {
      setSaving(null);
    }
  }

  function toggle<T extends string>(arr: T[], val: T): T[] {
    return arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val];
  }

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Brand Configuration</h1>
          <p className="text-sm text-slate-500">
            Configure per-brand tone, allowed languages, allowed actions, and average RTO freight cost.
          </p>
        </div>
        {message && (
          <div className="text-xs font-medium bg-emerald-50 border border-emerald-200 text-emerald-700 px-3 py-1.5 rounded-lg">
            {message}
          </div>
        )}
      </div>

      {brands.length === 0 ? (
        <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          No brands discovered yet. Click <strong>Poll NDRs Now</strong> to load brands from the TMS feed.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {brands.map((b, idx) => (
            <div key={b.id} className="bg-white rounded-xl border border-slate-200 p-5 shadow-sm space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-bold text-slate-900">{b.name}</h2>
                <button
                  disabled={saving === b.name}
                  onClick={() => void saveBrand(b)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold hover:bg-emerald-500 disabled:opacity-60"
                >
                  <Save className="w-3.5 h-3.5" /> {saving === b.name ? 'Saving...' : 'Save'}
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Tone</label>
                  <select
                    value={b.tone}
                    onChange={(e) => {
                      const next = [...brands];
                      next[idx] = { ...b, tone: e.target.value as BrandConfig['tone'] };
                      setBrands(next);
                    }}
                    className="w-full border border-slate-300 rounded-lg px-2 py-1.5 bg-white"
                  >
                    <option value="warm_professional">Warm Professional</option>
                    <option value="friendly_casual">Friendly Casual</option>
                    <option value="concise_formal">Concise Formal</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-slate-600 mb-1">Avg RTO Cost (₹)</label>
                  <input
                    type="number"
                    min={50}
                    max={2000}
                    value={b.avg_rto_cost_inr}
                    onChange={(e) => {
                      const next = [...brands];
                      next[idx] = { ...b, avg_rto_cost_inr: Number(e.target.value) };
                      setBrands(next);
                    }}
                    className="w-full border border-slate-300 rounded-lg px-2 py-1.5"
                  />
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-600 mb-1.5">Allowed Languages</div>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_LANGS.map((lang) => {
                    const active = b.allowed_languages.includes(lang);
                    return (
                      <button
                        key={lang}
                        onClick={() => {
                          const next = [...brands];
                          const updated = toggle(b.allowed_languages, lang);
                          if (updated.length > 0) {
                            next[idx] = { ...b, allowed_languages: updated };
                            setBrands(next);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs border font-medium uppercase ${
                          active
                            ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        {lang}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-600 mb-1.5">Allowed Actions</div>
                <div className="flex flex-wrap gap-1.5">
                  {ALL_ACTIONS.map((act) => {
                    const active = b.allowed_actions.includes(act);
                    return (
                      <button
                        key={act}
                        onClick={() => {
                          const next = [...brands];
                          const updated = toggle(b.allowed_actions, act);
                          if (updated.length > 0) {
                            next[idx] = { ...b, allowed_actions: updated };
                            setBrands(next);
                          }
                        }}
                        className={`px-2.5 py-1 rounded-full text-xs border font-medium ${
                          active
                            ? 'bg-indigo-50 border-indigo-300 text-indigo-800'
                            : 'bg-slate-50 border-slate-200 text-slate-400'
                        }`}
                      >
                        {act.replace('_', ' ')}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
