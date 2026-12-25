# Architecture — Dellivery NDR Rescue

## High-Level Topology

```mermaid
flowchart LR
  Customer["Customer Web Chat / Evaluator"] --> Worker["Cloudflare Worker (Hono API + Static Assets)"]
  Ops["Ops Console (React + Vite + Tailwind)"] --> Worker
  Cron["Cron Trigger (*/5 * * * *)"] --> Worker
  Worker --> D1[("Cloudflare D1 (SQLite)")]
  Worker --> AI["Workers AI (Free Tier Fallback)"]
  Worker --> TMS["Dellivery TMS Sandbox / Mock Adapter"]
```

## Conversation State Machine

```mermaid
stateDiagram-v2
  [*] --> opening_sent
  opening_sent --> awaiting_info: ambiguous / invalid date / bad pincode / off-topic / no-promise
  opening_sent --> awaiting_confirmation: valid reattempt / address / prepaid / rto
  awaiting_info --> awaiting_confirmation: valid details collected
  awaiting_confirmation --> resolved_rescued: confirm_yes + TMS ack (reattempt/address/prepaid)
  awaiting_confirmation --> resolved_rto: confirm_yes + TMS ack (rto)
  awaiting_confirmation --> awaiting_info: confirm_no
  opening_sent --> opted_out: STOP + TMS opt-out
  awaiting_info --> opted_out: STOP + TMS opt-out
  awaiting_confirmation --> opted_out: STOP + TMS opt-out
  opening_sent --> closed_politely: abuse
  opening_sent --> escalated: 1 reminder sent & unanswered / TMS failure
  awaiting_confirmation --> escalated: TMS write failure after reconcile
```

## Core Data Model (Cloudflare D1)
- `tenants`: Isolated tenant records (`eval_*` per evaluator TMS key fingerprint + default ops tenant).
- `brands`: Per-brand tone, allowed languages, allowed actions, and avg RTO cost.
- `shipments`: Masked customer info, reason code, attempt metadata, status, `rescue_action`, `confirmed_delivery`.
- `conversations`: Opaque unguessable ID, encrypted eval TMS key (AES-256-GCM), language, state, pending action, `reminder_sent_at`, `human_takeover`, `opted_out`.
- `messages`: Full conversation stream plus `body_redacted` copy.
- `opt_outs`: Persistent `STOP` suppression list.
- `idempotency_keys`: Durable mutation deduplication and `uncertain` reconciliation queue.
- `rate_limit_windows`: Persistent per-key 60-second sliding counter enforcing ≤ 30 req/min.
- `sync_state`: Paginated polling cursor (`next_page`).
- `timeline_events`: Immutable audit log for shipments, human takeover, and cron actions.
- `ai_usage_logs` & `eval_runs`: Free-tier AI budget enforcement and evaluation history.

## TMS Integration Workflow & Idempotency
1. **Rate Limit**: `D1RateLimiter` increments `(key_fingerprint, window_start)` and rejects/backs off above **30 req/min**.
2. **Retries**: Exponential backoff + jitter for `429` (honors `Retry-After`), transient `5xx`, and safe network failures.
3. **Pagination & Backlog Capacity**: Bounded multi-page polling (`per_page=50`, `maxPages=4` = **200 NDRs per 5-minute cron cycle** / **2,400 NDRs/hour**). Advances `sync_state.next_page`, stops early on `next_page === null` or `TmsRateLimitError`, stays strictly under **30 req/min**, and drains a 2,000-event backlog in ~50 minutes (steady-state new events contacted in ≤ 5 minutes).
4. **Idempotency**: Every mutation writes an `in_flight` row to `idempotency_keys`, sends `Idempotency-Key`, and skips duplicate calls if `succeeded`.
5. **Lost-Response Reconciliation**: On network timeout during a write, `RealTmsClient` reads back `GET /v1/shipments/{awb}` before falling back to `uncertain` for the 15-minute Cron sweeper.

## PII Protection & Tenant Isolation
- Phone numbers masked (`******3210`) before storing in `shipments`.
- `redactPiiForLlm()` removes phones, emails, IDs, street addresses, and pincodes prior to any Workers AI prompt.
- Prompt-injection patterns are blocked deterministically before LLM calls.
- Evaluator conversations persist supplied `tms_api_key` only as AES-256-GCM ciphertext; tenant isolation is enforced by `tenant_id` on every D1 query.

## Trade-offs
- **D1 vs Redis**: D1 gives ACID persistence and zero extra services at ₹0; slightly higher latency than in-memory Redis, completely acceptable for chat & 30 req/min TMS polling.
- **Hybrid agent vs pure LLM**: Deterministic fast-path gives 0-cost, instant, hallucination-free handling for common phrases and strict safety guarantees, while Workers AI handles ambiguous edge cases.
- **15-min Cron vs Webhooks**: TMS webhooks drop events intermittently per kickoff call; bounded polling + reconciliation guarantees zero missed NDRs.
