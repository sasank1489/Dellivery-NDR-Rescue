import { useEffect, useState } from 'react';
import { Bot, Hand, Send, UserCheck } from 'lucide-react';
import { StatusBadge } from '../components/StatusBadge.tsx';
import { apiFetch } from '../lib/api.ts';
import { getValidReattemptDates } from '../../shared/dates.ts';

interface ConvSummary {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  language: string;
  state: string;
  human_takeover: number;
  opted_out: number;
  customer_name: string | null;
  updated_at: string;
}

interface ConvMessage {
  id: string;
  sender: string;
  body: string;
  intent: string | null;
  created_at: string;
}

export function InboxPage({ refreshTick }: { refreshTick: number }) {
  const [list, setList] = useState<ConvSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<{ conversation: ConvSummary; messages: ConvMessage[] } | null>(null);
  const [replyText, setReplyText] = useState('');
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  async function loadList() {
    const res = await apiFetch<{ data: ConvSummary[] }>('/api/ops/conversations');
    setList(res.data);
    if (!selectedId && res.data.length > 0) {
      setSelectedId(res.data[0].id);
    }
  }

  async function loadDetail(id: string) {
    const res = await apiFetch<{ conversation: ConvSummary; messages: ConvMessage[] }>(
      `/api/ops/conversations/${id}`
    );
    setDetail(res);
  }

  useEffect(() => {
    void loadList();
  }, [refreshTick]);

  useEffect(() => {
    if (selectedId) void loadDetail(selectedId);
  }, [selectedId, refreshTick]);

  async function toggleTakeover(takeover: boolean) {
    if (!selectedId) return;
    setBusy(true);
    try {
      await apiFetch(`/api/ops/conversations/${selectedId}/${takeover ? 'takeover' : 'resume'}`, {
        method: 'POST',
      });
      await loadDetail(selectedId);
      await loadList();
      setToast(takeover ? 'Human takeover active — AI paused.' : 'AI handling resumed.');
    } finally {
      setBusy(false);
    }
  }

  async function sendManualReply() {
    if (!selectedId || !replyText.trim()) return;
    setBusy(true);
    try {
      await apiFetch(`/api/ops/conversations/${selectedId}/reply`, {
        method: 'POST',
        body: JSON.stringify({ text: replyText }),
      });
      setReplyText('');
      await loadDetail(selectedId);
      setToast('Operator reply sent.');
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Reply failed');
    } finally {
      setBusy(false);
    }
  }

  async function runQuickAction(action: 'prepaid' | 'rto' | 'reattempt') {
    if (!selectedId) return;
    setBusy(true);
    try {
      const payload =
        action === 'reattempt'
          ? { action: 'reattempt', date: getValidReattemptDates()[0], slot: 'evening' }
          : action === 'prepaid'
            ? { action: 'prepaid' }
            : { action: 'rto', reason: 'Confirmed by operator' };
      await apiFetch(`/api/ops/conversations/${selectedId}/action`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await loadDetail(selectedId);
      await loadList();
      setToast(`TMS action "${action}" confirmed.`);
    } catch (err) {
      setToast(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Conversation Inbox & Human Takeover</h1>
          <p className="text-sm text-slate-500">Pause AI, send manual operator replies, or trigger validated TMS actions.</p>
        </div>
        {toast && (
          <div className="text-xs font-medium bg-emerald-50 border border-emerald-200 text-emerald-800 px-3 py-1.5 rounded-lg">
            {toast}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-h-[580px]">
        {/* Left thread list */}
        <div className="lg:col-span-4 bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden flex flex-col">
          <div className="px-4 py-3 border-b border-slate-200 text-xs font-semibold uppercase text-slate-500">
            Active Threads ({list.length})
          </div>
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100">
            {list.length === 0 ? (
              <div className="p-6 text-sm text-slate-500 text-center">
                No conversations yet. Click <strong>Poll NDRs Now</strong> to start.
              </div>
            ) : (
              list.map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedId(c.id)}
                  className={`w-full text-left px-4 py-3 hover:bg-slate-50 transition-colors ${
                    selectedId === c.id ? 'bg-emerald-50/70 border-l-4 border-emerald-500' : ''
                  }`}
                >
                  <div className="flex items-center justify-between mb-1">
                    <span className="font-mono text-xs font-semibold text-slate-900">{c.awb}</span>
                    <span className="text-[10px] uppercase font-medium text-slate-500">{c.language}</span>
                  </div>
                  <div className="text-xs text-slate-600 truncate mb-1.5">
                    {c.customer_name || 'Customer'} · {c.brand}
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <StatusBadge value={c.state} />
                    {c.human_takeover ? (
                      <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-orange-700 bg-orange-50 px-2 py-0.5 rounded-full border border-orange-200">
                        <Hand className="w-2.5 h-2.5" /> Takeover
                      </span>
                    ) : null}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Right conversation detail */}
        <div className="lg:col-span-8 bg-white rounded-xl border border-slate-200 shadow-sm flex flex-col overflow-hidden">
          {!detail ? (
            <div className="flex-1 flex items-center justify-center text-sm text-slate-400">
              Select a conversation to inspect.
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 bg-slate-50">
                <div>
                  <div className="font-semibold text-sm text-slate-900">
                    {detail.conversation.awb} — {detail.conversation.brand}
                  </div>
                  <div className="text-xs text-slate-500">
                    {detail.conversation.reason_code} · Lang: {detail.conversation.language.toUpperCase()}
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap">
                  {detail.conversation.human_takeover ? (
                    <button
                      disabled={busy}
                      onClick={() => void toggleTakeover(false)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500"
                    >
                      <Bot className="w-3.5 h-3.5" /> Resume AI
                    </button>
                  ) : (
                    <button
                      disabled={busy}
                      onClick={() => void toggleTakeover(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-orange-600 text-white hover:bg-orange-500"
                    >
                      <UserCheck className="w-3.5 h-3.5" /> Take Over
                    </button>
                  )}
                  <button
                    disabled={busy}
                    onClick={() => void runQuickAction('reattempt')}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 bg-white hover:bg-slate-50"
                  >
                    Re-attempt
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void runQuickAction('prepaid')}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-slate-300 bg-white hover:bg-slate-50"
                  >
                    Send Prepaid
                  </button>
                  <button
                    disabled={busy}
                    onClick={() => void runQuickAction('rto')}
                    className="px-2.5 py-1.5 rounded-lg text-xs font-medium border border-rose-300 text-rose-700 bg-rose-50 hover:bg-rose-100"
                  >
                    Mark RTO
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-3 bg-slate-50/40 max-h-[420px]">
                {detail.messages.map((m) => (
                  <div
                    key={m.id}
                    className={`flex flex-col ${
                      m.sender === 'customer' ? 'items-start' : 'items-end'
                    }`}
                  >
                    <div
                      className={`max-w-[80%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-wrap shadow-sm ${
                        m.sender === 'customer'
                          ? 'bg-white border border-slate-200 text-slate-900'
                          : m.sender === 'operator'
                            ? 'bg-orange-600 text-white'
                            : 'bg-emerald-600 text-white'
                      }`}
                    >
                      {m.body}
                    </div>
                    <span className="text-[10px] text-slate-400 mt-1 px-1">
                      {m.sender} · {new Date(m.created_at).toLocaleTimeString()}
                    </span>
                  </div>
                ))}
              </div>

              <div className="p-3 border-t border-slate-200 bg-white flex gap-2">
                <input
                  value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void sendManualReply()}
                  disabled={Boolean(detail.conversation.opted_out)}
                  placeholder={
                    detail.conversation.opted_out
                      ? 'Customer opted out (STOP) — replies disabled'
                      : 'Send manual operator reply (auto-pauses AI)...'
                  }
                  className="flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500 focus:outline-none disabled:bg-slate-100"
                />
                <button
                  disabled={busy || Boolean(detail.conversation.opted_out) || !replyText.trim()}
                  onClick={() => void sendManualReply()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50"
                >
                  <Send className="w-3.5 h-3.5" /> Send
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
