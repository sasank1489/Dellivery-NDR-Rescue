# Testing & Evaluation Report

This report separates **verified automated/simulated results**, **historical live production evidence (Dec 25)**, and the **current external TMS sandbox incident (Dec 26)**.

- **Public URL**: https://dellivery-ndr-rescue.sasank-ndrescue.workers.dev
- **Latest Production Version ID**: `0ada4e20-62a1-4241-bdd3-6d8b8ba27327`
- **TMS Mode**: `real` (`https://d2fx6o52qv8n2b.cloudfront.net`)
- **Deployment Date**: December 26, 2026

## 1. Latest Verified Automated Results (December 26, 2026)
| Check | Command | Result |
|---|---|---|
| TypeScript check | `npm run typecheck` | **PASS** (0 errors) |
| Unit & integration tests | `npm test` | **131 / 131 passed** across 14 test files |
| Supplied 300-conversation eval harness | `npm run eval` | **300 / 300 passed (100.0%)** in simulated TMS mode |
| Workers AI smoke test | `npm run smoke:ai` | **PASS** (mocked binding: PII redaction, JSON parsing & quota check) |
| Playwright E2E tests | `npm run test:e2e -- --workers=1 --reporter=list --global-timeout=60000 --timeout=20000` | **5 / 5 passed**, clean exit code `0` |
| Production frontend build | `npm run build` | **PASS** (`dist/client/assets/index-BPn-A4lW.js`, 209.19 kB / 61.89 kB gzip) |

### 300-Conversation Evaluation Breakdown (Simulated TMS Mode)
- **Overall**: **300 / 300 (100.0%)**
- **By Language**: English (`en`) **94/94**, Hinglish (`hinglish`) **88/88**, Hindi Devanagari (`hi`) **69/69**, Tamil script (`ta`) **49/49**.
- **By NDR Reason**: `ADDRESS_ISSUE` **70/70**, `CUSTOMER_NOT_REACHABLE` **101/101**, `CUSTOMER_REFUSED` **45/45**, `FUTURE_DELIVERY_REQUESTED` **47/47**, `COD_NOT_READY` **37/37**.
- **Structured Field Correctness**: Re-attempt date & slot **100.0%**; invalid pincode rejection **100.0%**.
- **AI Usage in Eval Run**: 0 external LLM calls (`deterministic_fast_path`), **₹0.00** cost.

## 2. Historical Live Evidence (December 25, 2026)
| Live Check | Verified Result |
|---|---|
| Incognito access & auth cookies | **PASS** — `HttpOnly; SameSite=Lax; Secure`, no hardcoded credentials in prod bundle |
| Mandatory evaluator endpoints | **PASS** — `POST /api/eval/conversations` & `POST /api/eval/conversations/{id}/messages` |
| All 5 live TMS sandbox write actions | **PASS** (all 8 writes returned `HTTP 200` in `350–500ms`): `reattempt` (`DLV19CB100732`, `DLVSF9E4F41A` → `REATTEMPT_SCHEDULED`), `address_update` (`DLV19CB100225`, `DLV19CB100799`), `prepaid` (`DLV19CB100233`, `DLV19CB100800` → `PREPAID_PENDING`), `rto` (`DLV19CB100790` → `RTO_CONFIRMED`), `opt_out` (`DLV19CB100721`) |
| Live Cloudflare Workers AI inference (remote D1 telemetry) | **PASS** — `provider=workers_ai`, `model=@cf/google/gemma-4-26b-a4b-it`, `status=ok`, `tokens_in=124`, `tokens_out=7`, `latency_ms=644` *(distinct from `npm run smoke:ai` mocked binding test)* |

## 3. External TMS Sandbox Incident (December 26, 2026 — Reported to Organizers)
- **No successful live write-back is claimed on December 26, 2026.**
- All 5 live write attempts on Dec 26 (`DLV19CB101383`, `DLV19CB101775`, `DLV19CB101780`, `DLV19CB101778`, `DLV19CB101894`) failed with upstream `HTTP 500` (`TMS server error 500`), despite identical valid request payloads, headers, auth, and `Idempotency-Key` handling compared to Dec 25.
- Read-only verification confirmed upstream instability across multiple endpoints:
  - `POST /v1/sandbox/tenants` (unauthenticated synthetic tenant creation) → **`HTTP 500`** (`337ms`) `{"error":{"code":"INTERNAL","message":"Unexpected error"}}`
  - `GET /v1/shipments/DLV19CB101780` → **`HTTP 500`** (`81ms`) `{"error":{"code":"INTERNAL","message":"Upstream timeout"}}`
  - `GET /v1/shipments/DLV19CB101775` → alternated `HTTP 200` (`status: "NDR"`, `next_attempt: null`) and `HTTP 500` (`140ms`, `Upstream timeout`)
  - `GET /v1/shipments/DLV19CB101894` → `HTTP 200` (`status: "NDR"`, `next_attempt: null`) — mutation did not take effect
  - `GET /v1/pincodes/523225` → alternated `HTTP 500` (`Upstream timeout`) and `HTTP 200` (`{"pincode":"523225","valid":true,"serviceable":false}`)
  - `GET /v1/ndr?status=open&page=1&per_page=3` → `HTTP 200` (`72ms`, `total: 1999`)
- Our safety logic held all failed writes as `uncertain`, recorded `action.failed.reattempt` audit events, did not blindly retry or fake success, and escalated to ops.
- Incident report prepared and reported to the hackathon organizers.

## 4. Test Suite Inventory (14 Files, 131 Tests)
- `tests/unit/contextual-nlu-multiturn.test.ts` (32) — EN/HI/Hinglish/TA multi-turn context, `"29 is good"`, `"am"`/`"AM"`, bare `"pm"`, AI context redaction, safety guardrails, quota fallback
- `tests/unit/postal-intelligence.test.ts` (13) — 36/36 states & UTs, rural/urban, aliases, mismatch detection, real TMS `523001`/`523225` cases, international formats, `<10ms` cached lookup
- `tests/unit/prod-55516cbf-regressions.test.ts` (7) — `"29 is perfect"` on Dec 26 IST, combined `"2026-12-29,am"` / `"29 dec AM"` / `"dec 28 am"`, `"I am"` non-false-positive, `TodayIST`/`ValidReattemptDates` AI context, TMS 500 handling, `next_attempt` reconciliation, `523225` wording
- `tests/unit/tms-reconciliation.test.ts` (7) — shared `doesShipmentMatchAction` for `next_attempt` + legacy fields, mismatched date/slot, missing `next_attempt`, `PREPAID_PENDING`, `poller.ts` sweep, identical `Idempotency-Key` & duplicate-claim guard
- `tests/unit/conversational-intelligence.test.ts` (11), `tests/unit/multi-intent.test.ts` (7), `tests/unit/agent.test.ts` (14), `tests/unit/unseen-multilingual.test.ts` (7), `tests/unit/tms-client.test.ts` (6), `tests/unit/audit-security.test.ts` (2)
- `tests/integration/audit-matrix.test.ts` (10), `tests/integration/concurrency.test.ts` (4), `tests/integration/d1-quota.test.ts` (5), `tests/integration/api.test.ts` (6)
- `tests/e2e/ops-console.spec.ts` (5) — login hygiene, dashboard KPIs, inbox stale-response protection, analytics summary, chat auto-scroll & manual scroll preservation (managed via direct Vite `global-setup.ts` for clean exit on Windows).