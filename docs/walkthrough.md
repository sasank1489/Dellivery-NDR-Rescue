# 20-Minute Technical Walkthrough Answers

- **Live Deployment**: https://dellivery-ndr-rescue.sasank-ndrescue.workers.dev (Version `5f2e05ee-6526-4d11-9a09-731f9fc14503`)
- **GitHub**: https://github.com/sasank1489/Dellivery-NDR-Rescue

## 1. Why this architecture was selected
A single deployable **Cloudflare Workers + Hono + D1 + Workers AI + React/Vite** stack hits every constraint simultaneously: **₹0 free-tier budget**, zero Docker/Redis/Mongo ops overhead, persistent SQL storage (D1) for state/idempotency/rate-limits, built-in Cron Triggers for bounded polling and single reminders, and clean separation between the AI layer and deterministic TMS mutations.

## 2. How the AI agent works
It is a **hybrid architecture**:
1. **Guardrails first**: Opt-out (`STOP`), prompt-injection detection, abuse closure, and discount/refund refusal run before any state transition or AI call.
2. **Deterministic multilingual extractor**: Parses English, Hindi (Devanagari), Hinglish, and Tamil (Tamil script) for intents, IST dates (`today..+3`, no Sunday), slots, addresses (`line1`, `landmark`, `pincode`), prepaid requests, and RTO intent.
3. **Workers AI fallback**: Only ambiguous messages invoke **`@cf/google/gemma-4-26b-a4b-it`** with `chat_template_kwargs: { enable_thinking: false }`, `max_completion_tokens: 256`, `response_format: { type: 'json_object' }`, PII redacted, and a daily request cap. Verified live in remote D1 telemetry: `status=ok`, `tokens_in=124`, `tokens_out=7`, `latency_ms=644`.
4. **Explicit confirmation**: No TMS mutation fires until the customer explicitly confirms (`Yes, correct` / `Haan sahi hai` / `हाँ, सही है` / `ஆம், சரி`).

## 3. Three real production bugs caught & fixed
1. **Cloudflare `workerd` `Illegal invocation`**: Storing native `fetch` on `RealTmsClient` and calling `this.fetchImpl(...)` triggered `Illegal invocation` on the real runtime. Fixed with a bound wrapper `(input, init) => globalThis.fetch(input, init)` plus a strict receiver-checking regression test.
2. **Deprecated Workers AI model**: `@cf/meta/llama-3.1-8b-instruct` was deprecated on May 30, 2026 (`0/10,000` neurons consumed). Replaced with `@cf/google/gemma-4-26b-a4b-it` and honest telemetry (`ok` | `fallback` | `quota_exceeded` | `error` | `skipped`).
3. **Gemma 4 reasoning-token truncation**: Thinking tokens exhausted `max_tokens: 120`, leaving empty content (`status=fallback`, `tokens_out=120`, `latency_ms=2745`). Disabling thinking mode with `enable_thinking: false` and raising `max_completion_tokens` to `256` dropped output to **7 tokens** in **644 ms** (`status=ok`).

## 4. How double rescheduling is prevented
- Every TMS mutation gets a deterministic **persistent `Idempotency-Key`** (`ndr:{tenant}:{conv}:{action}:{sha256-digest}`).
- Stored in D1 `idempotency_keys` *before* sending the HTTP POST, and passed in the `Idempotency-Key` header to the TMS.
- Verified live on the public deployment: the rescheduled sandbox shipment (`REATTEMPT_SCHEDULED` for `2026-12-26 evening`) recorded **exactly one** matching timeline event.

## 5. How lost write responses are reconciled
- If a POST throws a network timeout or socket hang-up after the server may have accepted it, `RealTmsClient` immediately calls `GET /v1/shipments/{awb}` to **read back** the shipment state/timeline.
- If the target state is present, it marks the idempotency row `succeeded` (`reconciled: true`). Otherwise it marks it `uncertain` for the 5-minute Cron Trigger sweeper.

## 6. How customer PII is protected
- Raw phone numbers are masked (`******3210`) in D1 and UI views; hashes are used for lookup.
- `redactPiiForLlm()` removes phones, emails, IDs, street addresses, and pincodes prior to any Workers AI prompt.
- Evaluator TMS API keys are encrypted with **AES-256-GCM** using `ENCRYPTION_SECRET` and never returned to clients or logged.

## 7. How to explain a wrong reschedule to the operations head
Walk Ritu through the **Shipment Detail → Timeline & Idempotency Audit Log**: show the exact customer message, extracted date/slot, explicit confirmation message, and `Idempotency-Key` record proving no duplicate occurred. Clarify whether it was a customer typo, a parser gap (add as a regression test), or a brand rule gap, and show how an operator immediately corrects it via validated manual action.

## 8. Scope trade-offs & rollout targets
- **Verified now**: Live sandbox deployment, both evaluator endpoints, 1 real sandbox reschedule, live Gemma 4 inference, 35/35 Vitest, 300/300 simulated eval, 2/2 Playwright E2E.
- **Deferred (₹0 budget)**: Outbound voice calling, external paid WhatsApp BSP.
- **4-week pilot rollout targets** *(not yet claimed in production)*: RTO rate 31% → <24%, re-attempt success >70%, median time to resolve <2 hours, sustained polling SLA compliance, and verified physical deliveries.
