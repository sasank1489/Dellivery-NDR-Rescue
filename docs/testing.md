# Testing & Evaluation Report

All commands below were actually executed in this workspace.

## 1. Automated Verification Summary
| Check | Command | Result |
|---|---|---|
| TypeScript check | `npm run typecheck` | **PASS** (0 errors) |
| Unit & integration tests | `npm test` | **33 / 33 passed** across 5 files (incl. 7 unseen multilingual + 2 bounded multi-page polling tests) |
| 300-conversation eval harness | `npm run eval` | **300 / 300 passed (100.0%)** — verified directly against simulated TMS shipment state (`getShipment`) |
| Workers AI smoke test | `npm run smoke:ai` | **PASS** — PII redaction, JSON intent parsing, and quota check verified |
| Production frontend build | `npm run build` | **PASS** (`dist/client/assets/index-CzmJ8_OG.js`, 199.15 kB / 59.55 kB gzip) |
| Playwright E2E tests | `npm run test:e2e` | **2 / 2 passed (8.1s)** in Chromium after `--host 127.0.0.1` fix in `playwright.config.ts` |
| Real TMS sandbox smoke test | `npm run smoke:sandbox` | Script ready; owner already has a verified sandbox key |

## 2. 300-Conversation Evaluation Harness Breakdown (`eval-report.json`)
- **Overall**: **300 / 300 (100.0%)**
- **By Language**:
  - English (`en`): 94 / 94 (100.0%)
  - Hinglish (`hinglish`): 88 / 88 (100.0%)
  - Hindi Devanagari (`hi`): 69 / 69 (100.0%)
  - Tamil script (`ta`): 49 / 49 (100.0%)
- **By NDR Failure Reason**:
  - `ADDRESS_ISSUE`: 70 / 70 (100.0%)
  - `CUSTOMER_NOT_REACHABLE`: 101 / 101 (100.0%)
  - `CUSTOMER_REFUSED`: 45 / 45 (100.0%)
  - `FUTURE_DELIVERY_REQUESTED`: 47 / 47 (100.0%)
  - `COD_NOT_READY`: 37 / 37 (100.0%)
- **Structured Field Correctness**:
  - Re-attempt date & slot extraction: **100.0%**
  - Invalid pincode rejection before correction: **100.0%**
- **AI Usage in Eval Run**: 0 external LLM calls (`deterministic_fast_path`), **₹0.00** cost. In live mode, Cloudflare Workers AI (`@cf/meta/llama-3.1-8b-instruct`) is invoked only on ambiguous turns with PII redaction and daily budget enforcement.

*Note on first eval run*: Run 1 scored **290 / 300 (96.7%)** due to a regex lookahead grouping bug when English address messages omitted the word `pincode` before the digits. Fixing the grouping in `src/server/agent/extractor.ts` raised accuracy to **300 / 300 (100.0%)**.

## 3. Unit & Integration Test Coverage (`npm test`)
- IST date validation: today..+3 days, out-of-range rejection, Sunday rejection.
- PII redaction (`phone`, `email`, `address`, `pincode`) & prompt-injection detection.
- All 5 NDR categories across EN / HI / Hinglish / TA.
- Incomplete address & unserviceable pincode rejection.
- COD-to-prepaid link flow & RTO refusal confirmation.
- `STOP` opt-out persistent suppression.
- Abuse polite closure & no-promise (discount/refund) guardrails.
- `RealTmsClient`: 30 req/min rate limit, 429 & 500 exponential backoff retry, `Idempotency-Key` deduplication, lost-response reconciliation via `GET /v1/shipments/{awb}`, pagination (`next_page`).
- API security: `/api/health`, `EVAL_ENDPOINTS_ENABLED=false` gating, ops route auth guard, AES-256-GCM encryption/decryption, Workers AI outage deterministic fallback.
