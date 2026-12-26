# Architecture — Dellivery NDR Rescue

## High-Level Topology

```mermaid
flowchart LR
  Customer["Customer Web Chat / Evaluator"] --> Worker["Cloudflare Worker (Hono API + Static Assets)"]
  Ops["Ops Console (React + Vite + Tailwind)"] --> Worker
  Cron["Cron Trigger (*/5 * * * *)"] --> Worker
  Worker --> D1[("Cloudflare D1 (SQLite)")]
  Worker --> Assets["Workers Assets (Sharded India Post Index)"]
  Worker --> AI["Workers AI (@cf/google/gemma-4-26b-a4b-it)"]
  Worker --> TMS["Dellivery TMS Sandbox / Mock Adapter"]
```

## End-to-End Agent Workflow

```mermaid
flowchart TD
  In["Customer Message"] --> Opt["Check STOP / Opt-Out"]
  Opt --> Lang["Detect Language (EN / HI / Hinglish / TA)"]
  Lang --> Inj["Prompt-Injection Guardrail"]
  Inj --> Det["Deterministic Fast Path (extractor.ts)"]
  Det -->|Clear intent & fields| Val["6-Layer Validation (dates, Sunday, postal, TMS, policy)"]
  Det -->|Ambiguous| AI["Context-Aware Workers AI (PII-redacted context + TodayIST + ValidDates)"]
  AI --> Allow["Strict JSON Allowlist Parser"]
  Allow --> Val
  Val -->|Missing field| Clar["Targeted Clarification (persist draft in pending_action_json)"]
  Val -->|Complete & valid| Conf["Explicit Customer Confirmation Prompt"]
  Conf -->|Yes| Exec["Idempotent TMS Write (ordered multi-action plan)"]
  Exec -->|HTTP 200| Sync["Sync D1 Metadata + Audit Timeline"]
  Exec -->|Timeout / 500| Rec["Read-Back Reconciliation (next_attempt / legacy fields)"]
  Rec -->|Not confirmed| Esc["Mark uncertain + log action.failed + escalate to ops"]
```

## Conversation State Machine

```mermaid
stateDiagram-v2
  [*] --> opening_sent
  opening_sent --> awaiting_info: ambiguous / invalid date / bad pincode / off-topic / no-promise / missing slot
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

## Core Data Model & D1 Optimizations (Cloudflare D1)
- `tenants`: Isolated tenant records (`eval_*` per evaluator TMS key fingerprint + default ops tenant).
- `brands`: Per-brand tone, allowed languages, allowed actions, and avg RTO cost.
- `shipments`: Masked customer info, reason code, attempt metadata, status, `rescue_action`, `confirmed_delivery`.
- `conversations`: Opaque unguessable ID, encrypted eval TMS key (AES-256-GCM), language, state, `pending_action_json` (persisting `offeredDates`, `offeredSlots`, `draftDate`, `draftSlot`, `awaitingSlot`, `awaitingAmPm`, `lastAgentQuestion`, and `plannedActions` with zero extra migrations), `reminder_sent_at`, `human_takeover`, `opted_out`.
- `messages`: Full conversation stream plus `body_redacted` copy.
- `opt_outs`: Persistent `STOP` suppression list.
- `idempotency_keys`: Durable mutation deduplication (`claim()` atomic lock) and `uncertain` reconciliation queue.
- `rate_limit_windows`: Persistent per-key 60-second sliding counter enforcing ≤ 30 req/min.
- `sync_state`: Paginated polling cursor (`next_page`).
- `timeline_events`: Immutable audit log for outreach, confirmed actions, `action.failed.<action>` events, human takeover, reconciliation, and cron escalations.
- `ai_usage_logs` & `eval_runs`: Free-tier AI budget enforcement and evaluation history.
- **D1 Quota Optimizations**: `migrations/0002_indexes_and_metrics.sql` composite indexes, per-isolate dashboard metrics cache with invalidation on writes, batch AWB existence checks during polling, per-isolate tenant memoization, and graceful `503` handling on D1 quota errors.

## Nationwide Postal Intelligence (Static Sharded Assets)
- Dataset: 157,123 official India Post records → 19,297 unique PINs across **36/36** states & UTs and 737 districts (see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
- Stored under `src/client/public/postal/` (`dist/client/postal/` at build) and fetched via `env.ASSETS` (**0 D1 reads/writes**, **0 extra Worker JS bundle bytes**, bounded 24-shard LRU cache per isolate):
  - `pin/<2-digit>.json` (69 shards, 2.39 MB total, max 93.3 KB)
  - `loc/<2-char>.json` (595 shards, 7.02 MB total, max 385.4 KB)
- **Strict 6-layer separation**: format check → official directory existence → location consistency → TMS serviceability → TMS API availability → explicit confirmation.
- Country-aware `PostalAdapter` registry (`src/server/postal/service.ts`) allows future international adapters without changing the core conversation engine.

## TMS Integration, Idempotency & Shared Reconciliation
1. **Rate Limit**: `D1RateLimiter` enforces **≤ 30 req/min** per API key fingerprint.
2. **Retries**: Exponential backoff + jitter for `429` (`Retry-After`), transient `5xx`, and network errors. Write retries (`5xx` or network errors) are strictly gated on having an `Idempotency-Key` header and reuse the exact same key.
3. **Pagination**: Bounded multi-page polling (`per_page=50`, `maxPages=4` = 200 NDRs per 5-minute cron run / 2,400 NDRs/hour).
4. **Atomic Idempotency**: `idempotencyStore.claim()` prevents duplicate concurrent mutations (`HTTP 409` on active `in_flight` claims).
5. **Shared Reconciliation** (`src/server/tms/reconcile.ts`): `doesShipmentMatchAction()` is shared by both `RealTmsClient.reconcileOutcome` and `poller.ts` (`reconcileUncertainWrites`), supporting the real sandbox `next_attempt: { date, slot }` structure, legacy `reattempt_date`/`reattempt_slot`, `PREPAID_PENDING`, `address_update`, `rto`, and `opt_out`.

## Security, PII Protection & Tenant Isolation
- Phone numbers masked (`******3210`) before persisting in `shipments`.
- `redactPiiForLlm()` strips phones, emails, IDs, street lines, and PINs from both customer input **and** prior agent questions before any Workers AI prompt.
- Prompt-injection patterns blocked deterministically before LLM calls.
- Evaluator API keys encrypted with AES-256-GCM; all D1 queries scoped by `tenant_id`.
- Production auth uses `HttpOnly; SameSite=Lax; Secure` session cookies with no hardcoded demo credentials in the client bundle.

## Technology Choices & Trade-Offs (₹0 Budget)
- **Cloudflare Workers + Hono + D1 + Assets**: Single serverless deployment at ₹0 free tier; ACID SQLite + unlimited free static asset fetches for postal shards; no Docker/Redis/MongoDB/Elasticsearch.
- **Hybrid deterministic + Workers AI**: Zero-cost, instant, hallucination-free fast path for clear replies, invoking `@cf/google/gemma-4-26b-a4b-it` only for genuinely ambiguous turns.
- **Cron polling vs. webhooks**: Reliable catch-up for missed NDR events while staying strictly under 30 req/min.
- **No outbound voice calling**: Optional bonus intentionally skipped to stay within ₹0 budget.