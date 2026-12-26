# Dellivery NDR Rescue — India AI Open Round 2

A complete, live-deployed, **₹0 free-tier** NDR rescue platform built on **Cloudflare Workers, Hono, D1, Workers AI (`@cf/google/gemma-4-26b-a4b-it`), Workers Static Assets, Cron Triggers, React, Vite, TypeScript, and Tailwind CSS**.

- **Live Deployment**: https://dellivery-ndr-rescue.sasank-ndrescue.workers.dev
- **GitHub Repository**: https://github.com/sasank1489/Dellivery-NDR-Rescue
- **Latest Production Version ID**: `0ada4e20-62a1-4241-bdd3-6d8b8ba27327`
- **TMS Mode**: `real` (`https://d2fx6o52qv8n2b.cloudfront.net`)
- **Deployment Date**: December 26, 2026

## Problem & Solution
Non-Delivery Reports (NDRs) cause costly Return-to-Origin (RTO) shipments when couriers cannot reach customers, addresses are incomplete, COD cash is not ready, or delivery timing does not work. **Dellivery NDR Rescue** replaces manual follow-ups with a multilingual, context-aware conversational agent backed by deterministic safety guardrails, nationwide Indian postal intelligence, idempotent TMS integration, and a full operations console with human takeover — built strictly at **₹0 infrastructure cost**.

## Latest Verified Results (December 26, 2026)
| Check | Result | Notes |
|---|---|---|
| TypeScript (`npm run typecheck`) | **PASS** | 0 errors |
| Unit & integration tests (`npm test`) | **131 / 131 passed** | Across 14 test files |
| Simulated benchmark eval (`npm run eval`) | **300 / 300 (100.0%)** | EN 94/94, Hinglish 88/88, HI 69/69, TA 49/49 |
| Workers AI smoke test (`npm run smoke:ai`) | **PASS** | Mocked binding verifying PII redaction, JSON parsing & quota check |
| Playwright E2E (`npm run test:e2e`) | **5 / 5 passed** | Clean exit code `0` (direct Vite `globalSetup` teardown) |
| Production build (`npm run build`) | **PASS** | `dist/client/assets/index-BPn-A4lW.js` (209.19 kB / 61.89 kB gzip) |

### Live Production Evidence vs. Current External TMS Incident
- **Live Workers AI telemetry (historical remote D1 proof)**: `provider = workers_ai`, `model = @cf/google/gemma-4-26b-a4b-it`, `status = ok`, `tokens_in = 124`, `tokens_out = 7`, `latency_ms = 644`.
- **December 25, 2026 — Successful live TMS write-backs**: All 8 live sandbox write operations succeeded with `HTTP 200` in `350–500ms` across `reattempt` (`DLV19CB100732`, `DLVSF9E4F41A` → `REATTEMPT_SCHEDULED`), `address_update` (`DLV19CB100225`, `DLV19CB100799`), `prepaid` (`DLV19CB100233`, `DLV19CB100800` → `PREPAID_PENDING`), `rto` (`DLV19CB100790` → `RTO_CONFIRMED`), and `opt_out` (`DLV19CB100721`).
- **December 26, 2026 — External TMS sandbox incident (reported to organizers)**: The upstream sandbox (`https://d2fx6o52qv8n2b.cloudfront.net`) returned `HTTP 500` errors on write mutations (`DLV19CB101383`, `DLV19CB101775`, `DLV19CB101780`, `DLV19CB101778`, `DLV19CB101894`), intermittent `GET /v1/shipments/{awb}` timeouts, and unauthenticated tenant creation (`POST /v1/sandbox/tenants` → `HTTP 500 {"error":{"code":"INTERNAL","message":"Unexpected error"}}` in `337ms`). **No successful live write-back is claimed on December 26.** All failed mutations were safely marked `uncertain` with `action.failed.reattempt` audit events and escalated to ops without blind retries.

> **Scope note**: Simulated eval results validate the supplied 300-conversation pack in mock TMS mode. Live TMS evidence reflects the historical December 25 sandbox transactions and the December 26 upstream outage report.

## Implemented Features
- **Multilingual Hybrid NLU Agent** (`src/server/agent/`): English, Hindi (Devanagari), Hinglish, and Tamil (Tamil script) across all 5 NDR categories (`CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, `FUTURE_DELIVERY_REQUESTED`, `CUSTOMER_REFUSED`, `COD_NOT_READY`). Handles code-switching, typos, incomplete sentences, short contextual replies (`"29 is perfect"`, `"am"`/`"AM"`), combined date+slot expressions (`"2026-12-29,am"`, `"29 dec AM"`, `"dec 28 am"`), and AM/PM vs. PM afternoon/evening clarification.
- **Context-Aware Workers AI + Deterministic Guardrails**: `@cf/google/gemma-4-26b-a4b-it` invoked **only** when deterministic extraction is ambiguous, receiving bounded PII-redacted context (`TodayIST`, `ValidReattemptDates`, `State`, `PrevAgentQuestion`, `OfferedDates`, `OfferedSlots`, `Collected`, `MissingFields`, `PendingAction`, `AwaitingConfirmation`). AI output is allowlist-validated and **never** directly authorizes TMS mutations.
- **Nationwide Indian Postal Intelligence** (`src/server/postal/`, `src/client/public/postal/`): 157,123 official records (19,297 unique PINs, **36/36** states & UTs, 737 districts) sharded into compact static assets (69 PIN shards / 2.39 MB, 595 location shards / 7.02 MB) served via Cloudflare Workers `ASSETS` (**0 D1 reads/writes**). Cleanly separates format validation → official India Post existence → location consistency → TMS serviceability → TMS availability → explicit confirmation. Includes country-aware adapter interface for future international expansion.
- **Multi-Intent Execution, Explicit Confirmation & Partial-Failure Recovery**: Dependency-safe sequencing (`address_update` → `prepaid` → `reattempt` → `rto`), persistent `plannedActions`, never repeating already-succeeded steps, and halting safely on failure.
- **Resilient TMS Integration & Shared Reconciliation** (`src/server/tms/`): Real sandbox + mock adapters, D1-backed ≤30 req/min rate limiting, exponential backoff + jitter (writes retried only with `Idempotency-Key`), atomic `claim()` deduplication, and shared `doesShipmentMatchAction()` reconciliation supporting both `next_attempt: { date, slot }` and legacy flat fields.
- **Operations Console & Customer Chat** (`src/client/`): Dashboard with D1-cached KPIs, shipments search/filters, shipment detail timeline + idempotency audit log, inbox with human takeover & manual actions, WhatsApp-style customer chat simulator (with double-rAF + `ResizeObserver` auto-scroll preserving manual scroll-up), evaluation analytics, and brand configuration.
- **Mandatory Evaluator Endpoints** (`src/server/routes/eval.ts`): Flag-gated (`EVAL_ENDPOINTS_ENABLED`), tenant-isolated, AES-256-GCM encrypted key persistence.
- **Legal & Safety Guardrails**: Persistent `STOP` opt-out suppression, single non-response reminder + escalation cron (`*/5 * * * *`), abuse polite closure, no-promise guardrail (no discounts/refunds/free delivery), PII redaction, and prompt-injection defense.
- **D1 Quota Optimization**: In-memory dashboard metrics cache, indexed pagination (`migrations/0002_indexes_and_metrics.sql`), batch AWB existence checks in polling, and quota-error (`503`) graceful fallback.

## Quick Start (Windows PowerShell)
```powershell
npm install
Copy-Item .env.example .dev.vars
npm run db:migrate:local

# Terminal 1: Cloudflare Worker API + D1
npm run dev:worker

# Terminal 2: React + Vite UI (proxies /api -> :8787)
npm run dev
```

## Ops Console & TMS Configuration
- **Local dev**: configure `DEMO_OPS_EMAIL`, `DEMO_OPS_PASSWORD`, `TMS_MODE`, `TMS_BASE_URL`, `TMS_API_KEY`, `ENCRYPTION_SECRET`, and `SESSION_SECRET` in local `.dev.vars` (never committed).
- **Production**: store credentials via `npx wrangler secret put <NAME>`. Do not hardcode credentials in code or docs.
- **TMS Sandbox**: `https://d2fx6o52qv8n2b.cloudfront.net` (create an isolated tenant via `POST /v1/sandbox/tenants` with `{"name": "Your Tenant"}`).

## Mandatory Evaluator Endpoints
Controlled by `EVAL_ENDPOINTS_ENABLED=true`. Does not require ops console login.

```http
POST /api/eval/conversations
Content-Type: application/json

{ "awb": "shipment-awb", "tms_api_key": "tenant-api-key" }
```
Response: `{ "conversation_id": "evc_...", "messages": [{ "text": "Agent opening message" }] }`

```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json

{ "text": "customer message" }
```
Response: `{ "messages": [{ "text": "Agent response" }] }`

## Test & Verification Commands
```powershell
npm run typecheck      # TypeScript validation
npm test               # Vitest unit + integration tests (131 tests across 14 files)
npm run eval           # 300-conversation evaluation harness (simulated TMS mode)
npm run smoke:ai       # Workers AI mock-binding integration, PII redaction & quota check
npm run build          # Production Vite build
npm run test:e2e       # Playwright browser tests (direct Vite globalSetup, 5 tests)
```

## Rebuild Nationwide Postal Index (Reproducible)
```powershell
POSTAL_CSV_PATH=.local/postal/pincode.csv npx tsx scripts/build-postal-index.ts
```
See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and `/postal/metadata.json` for full attribution, GODL-India & MIT licences, mirror commit SHA (`d26206918dd2fb9f155bfba18de0421bd5fa0ca8`, `2024-05-05T10:14:52Z`), and verified SHA-256 (`84AF12FA29ADDDEDFA9ADDCF46546000D89D2E2899B2993DC88050FAFC8861E2`).

## Zero-Budget Limitations
- **Outbound voice calling** is an optional bonus feature intentionally excluded to preserve the strictly **₹0 free-tier** architecture.
- Postal directory assets are a transformed **historical snapshot** from a third-party GitHub mirror of `data.gov.in` (upstream publication date unknown/unverified); presence in the directory never overrides live TMS serviceability.
- Raw pilot datasets (`*.zip`, `*.jsonl`), `.dev.vars`, `.env`, and local SQLite state are gitignored and never committed.

## Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — System topology, state machine, postal asset architecture, reconciliation & D1 optimizations
- [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) — Official India Post provenance, GODL-India & MIT licences, checksums
- [docs/discovery.md](docs/discovery.md) — Pilot pack discovery summary
- [docs/deployment.md](docs/deployment.md) — Windows PowerShell Cloudflare setup & deployment guide
- [docs/testing.md](docs/testing.md) — Detailed test results, live evidence & December 26 TMS incident
- [docs/ai-usage-log.md](docs/ai-usage-log.md) — Workers AI telemetry & free-tier controls
- [docs/walkthrough.md](docs/walkthrough.md) — Demo walkthrough & engineering Q&A
- [docs/final-verification.md](docs/final-verification.md) — Complete M1–M6, G1–G2 & bonus readiness matrix