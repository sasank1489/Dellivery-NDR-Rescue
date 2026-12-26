import { useEffect, useRef, useState } from 'react';
import { Search, Send, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';
import { useChatAutoScroll } from '../lib/useChatAutoScroll.ts';

interface ConvItem {
  id: string;
  awb: string;
  brand: string;
  reason_code: string;
  language: string;
  customer_name: string | null;
  state: string;
}

interface MsgItem {
  id: string;
  sender: string;
  body: string;
  created_at: string;
}

const QUICK_PROMPTS = [
  'Deliver tomorrow in the evening please',
  'Yes, correct',
  'Address galat hai. Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 560038',
  'UPI link bhej do, abhi pay karta hoon',
  'ஆம் வேண்டும். நாளை மாலை வாருங்கள்.',
  'हाँ चाहिए, परसों शाम में आ जाइए।',
  'STOP',
];

export function CustomerChatPage({ refreshTick }: { refreshTick: number }) {
  const [convs, setConvs] = useState<ConvItem[]>([]);
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string>('');
  const [loadedConvId, setLoadedConvId] = useState<string>('');
  const [messages, setMessages] = useState<MsgItem[]>([]);
  const [loadingThread, setLoadingThread] = useState(false);
  const [threadError, setThreadError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [scrollTick, setScrollTick] = useState(0);
  const reqIdRef = useRef(0);

  async function loadConvs(query = search) {
    const params = new URLSearchParams({ page: '1', page_size: '50' });
    if (query.trim()) params.set('q', query.trim());
    const r = await apiFetch<{ data: ConvItem[] }>(`/api/ops/conversations?${params.toString()}`);
    setConvs(r.data);
    if (!selectedId && r.data.length > 0) {
      setSelectedId(r.data[0].id);
    }
  }

  useEffect(() => {
    void loadConvs();
  }, [refreshTick]);

  async function loadThread(id: string) {
    if (!id) return;
    const reqId = ++reqIdRef.current;
    setLoadingThread(true);
    setThreadError(null);
    try {
      const r = await apiFetch<{ messages: MsgItem[] }>(
        `/api/ops/conversations/${encodeURIComponent(id)}`
      );
      if (reqId !== reqIdRef.current) return;
      setMessages(r.messages);
      setLoadedConvId(id);
    } catch (err) {
      if (reqId !== reqIdRef.current) return;
      setMessages([]);
      setLoadedConvId('');
      setThreadError(err instanceof Error ? err.message : 'Failed to load messages');
    } finally {
      if (reqId === reqIdRef.current) {
        setLoadingThread(false);
      }
    }
  }

  useEffect(() => {
    // Immediately clear prior conversation messages to eliminate stale flash
    setMessages([]);
    setLoadedConvId('');
    setThreadError(null);
    if (selectedId) {
      void loadThread(selectedId);
    } else {
      reqIdRef.current++;
      setLoadingThread(false);
    }
  }, [selectedId]);

  const threadReady = Boolean(selectedId && loadedConvId === selectedId && !loadingThread);
  const { containerRef, handleScroll } = useChatAutoScroll({
    conversationId: loadedConvId,
    messageCount: messages.length,
    ready: threadReady,
    forceScrollTick: scrollTick,
  });

  async function sendCustomer(messageText: string) {
    if (!threadReady || !messageText.trim()) return;
    const targetId = selectedId;
    setSending(true);
    try {
      await apiFetch(`/api/ops/conversations/${encodeURIComponent(targetId)}/customer-message`, {
        method: 'POST',
        body: JSON.stringify({ text: messageText }),
      });
      setText('');
      // Only reload if the user is still viewing the same conversation
      if (selectedId === targetId) {
        setScrollTick((t) => t + 1);
        await loadThread(targetId);
      }
    } finally {
      setSending(false);
    }
  }

  const active = convs.find((c) => c.id === selectedId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Customer-Facing Chat Simulator</h1>
          <p className="text-sm text-slate-500">Test English, Hindi, Hinglish, and Tamil customer replies live.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void loadConvs(search)}
              placeholder="Find AWB or brand..."
              className="pl-8 pr-3 py-2 text-xs border border-slate-300 rounded-lg bg-white w-44"
            />
          </div>
          <select
            value={selectedId}
            onChange={(e) => setSelectedId(e.target.value)}
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white max-w-xs"
            aria-label="Select conversation"
          >
            {convs.length === 0 && <option value="">Poll NDRs first...</option>}
            {convs.map((c) => (
              <option key={c.id} value={c.id}>
                {c.awb} · {c.brand} ({c.reason_code})
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="max-w-lg mx-auto rounded-3xl overflow-hidden border-4 border-slate-800 shadow-2xl bg-[#efeae2]">
        <div className="bg-emerald-900 text-white px-4 py-3 flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-emerald-400 text-emerald-950 font-black flex items-center justify-center text-sm">
            D
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-sm font-semibold flex items-center gap-1.5">
              Dellivery Assist <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
            </div>
            <div className="text-[11px] text-emerald-200 truncate">
              {active ? `${active.brand} · ${active.awb}` : 'Verified delivery support'}
            </div>
          </div>
        </div>

        <div
          ref={containerRef}
          onScroll={handleScroll}
          className="h-[400px] overflow-y-auto p-4 space-y-2.5"
          data-testid="chat-messages"
        >
          {loadingThread ? (
            <div className="text-center text-xs text-slate-600 mt-20 bg-white/80 rounded-xl p-3">
              Loading conversation...
            </div>
          ) : threadError ? (
            <div className="text-center text-xs text-rose-700 mt-20 bg-rose-50 border border-rose-200 rounded-xl p-3">
              {threadError}
            </div>
          ) : messages.length === 0 ? (
            <div className="text-center text-xs text-slate-500 mt-20 bg-white/80 rounded-xl p-3">
              Select a shipment conversation or poll NDRs to begin chatting.
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`flex ${m.sender === 'customer' ? 'justify-end' : 'justify-start'}`}
              >
                <div
                  className={`max-w-[82%] rounded-2xl px-3.5 py-2 text-sm shadow-sm whitespace-pre-wrap ${
                    m.sender === 'customer'
                      ? 'bg-emerald-200 text-slate-900 rounded-tr-sm'
                      : 'bg-white text-slate-900 rounded-tl-sm'
                  }`}
                >
                  <div>{m.body}</div>
                  <div className="text-[10px] text-slate-500 text-right mt-1">
                    {new Date(m.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <div className="bg-slate-100 p-2.5 flex items-center gap-2 border-t border-slate-200">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && void sendCustomer(text)}
            disabled={sending || !threadReady}
            placeholder="Type as customer (EN / HI / Hinglish / TA)..."
            className="flex-1 bg-white rounded-full px-4 py-2 text-sm border border-slate-300 focus:outline-none focus:ring-2 focus:ring-emerald-500 disabled:bg-slate-200"
          />
          <button
            disabled={sending || !text.trim() || !threadReady}
            onClick={() => void sendCustomer(text)}
            className="h-9 w-9 rounded-full bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white flex items-center justify-center"
            aria-label="Send message"
          >
            <Send className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="max-w-lg mx-auto">
        <div className="text-xs font-medium text-slate-500 mb-2">Quick sample replies:</div>
        <div className="flex flex-wrap gap-2">
          {QUICK_PROMPTS.map((p) => (
            <button
              key={p}
              onClick={() => void sendCustomer(p)}
              disabled={sending || !threadReady}
              className="text-xs bg-white border border-slate-300 hover:border-emerald-500 hover:text-emerald-700 rounded-full px-3 py-1 transition-colors disabled:opacity-50"
            >
              {p.length > 36 ? `${p.slice(0, 36)}…` : p}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
