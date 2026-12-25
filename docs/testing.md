# Testing & Evaluation Report

This report clearly separates **verified live production checks** from **simulated/local automated tests**.

## 1. Verified Live Production Checks
- **Public URL**: https://dellivery-ndr-rescue.sasank-ndrescue.workers.dev
- **Production Version ID**: `61e05f91-b6be-423b-aecb-d1b9f493759b`
- **GitHub**: https://github.com/sasank1489/Dellivery-NDR-Rescue (commit `5437c0f`)

| Live Check | Verified Result |
|---|---|
| Incognito access & authentication | **PASS** — login flow verified in incognito browser session |
| Mandatory evaluator endpoints | **PASS** — both `POST /api/eval/conversations` and `POST /api/eval/conversations/{id}/messages` verified live |
| Real TMS sandbox write-back | **PASS** — shipment independently confirmed as `REATTEMPT_SCHEDULED` for `2026-12-26 evening`, with **1** matching timeline event |
| Live Cloudflare Workers AI inference (remote D1 telemetry) | **PASS** — `provider=workers_ai`, `model=@cf/google/gemma-4-26b-a4b-it`, `status=ok`, `tokens_in=124`, `tokens_out=7`, `latency_ms=644` |

### Engineering Lessons Found & Fixed During Live Testing
1. **Cloudflare `workerd` `Illegal invocation` error**: Calling `this.fetchImpl(...)` on an unbound native `fetch` threw `Illegal invocation` in `workerd`. Fixed in `src/server/tms/real-client.ts` with a bound wrapper `(input, init) => globalThis.fetch(input, init)` and a regression test.
2. **Deprecated Workers AI model**: `@cf/meta/llama-3.1-8b-instruct` was deprecated on May 30, 2026, causing silent fallback (`0/10,000` neurons). Replaced with `@cf/google/gemma-4-26b-a4b-it`.
3. **Gemma 4 reasoning-token truncation**: Initial live call returned `status=fallback`, `tokens_in=122`, `tokens_out=120`, `latency_ms=2745`. Fixed with `chat_template_kwargs: { enable_thinking: false }`, `max_completion_tokens: 256`, and `response_format: { type: 'json_object' }`, verified live at `status=ok`, `tokens_in=124`, `tokens_out=7`, `latency_ms=644`.

## 2. Simulated / Local Automated Verification
| Check | Command | Result |
|---|---|---|
| TypeScript check | `npm run typecheck` | **PASS** (0 errors) |
| Unit & integration tests | `npm test` | **49 / 49 passed** across 7 files |
| Supplied 300-conversation eval harness | `npm run eval` | **300 / 300 passed (100.0%)** in simulated TMS mode (`getShipment` state verified) |
| Playwright E2E tests | `npm run test:e2e` | **4 / 4 passed** in Chromium |
| Production auth cookie attributes | Manual check | **Verified** — `HttpOnly; SameSite=Lax; Secure` on HTTPS |
| Production frontend build | `npm run build` | **PASS** (`dist/client/assets/index-CzmJ8_OG.js`, 199.15 kB / 59.55 kB gzip) |

## 3. 300-Conversation Evaluation Breakdown (Simulated TMS Mode)
- **Overall**: **300 / 300 (100.0%)**
- **By Language**: English (`en`) 94/94, Hinglish (`hinglish`) 88/88, Hindi Devanagari (`hi`) 69/69, Tamil script (`ta`) 49/49.
- **By NDR Reason**: `ADDRESS_ISSUE` 70/70, `CUSTOMER_NOT_REACHABLE` 101/101, `CUSTOMER_REFUSED` 45/45, `FUTURE_DELIVERY_REQUESTED` 47/47, `COD_NOT_READY` 37/37.
- **Structured Field Correctness**: Re-attempt date & slot **100.0%**; invalid pincode rejection **100.0%**.
- **AI Usage in Eval Run**: 0 external LLM calls (`deterministic_fast_path`), **₹0.00** cost.

> **Important**: Simulated eval results validate the supplied 300-conversation pack and do **not** claim hidden-test accuracy, confirmed physical deliveries, sustained polling SLA compliance, or real-world RTO reductions.

## 4. Unit & Integration Test Coverage (`npm test`)
- IST date validation (today..+3 days, out-of-range, Sundays).
- PII redaction & prompt-injection detection.
- All 5 NDR categories across EN / HI / Hinglish / TA + 7 unseen multilingual generalization tests.
- Incomplete address & unserviceable pincode rejection.
- COD-to-prepaid link flow, RTO confirmation, `STOP` suppression, abuse closure, no-promise guardrails.
- `RealTmsClient`: `workerd` `Illegal invocation` receiver regression, 30 req/min rate limit, 429/500 backoff retry, `Idempotency-Key` deduplication, lost-response reconciliation, pagination (`next_page`), bounded multi-page batch polling (`maxPages=4`).
- Workers AI: Gemma 4 `chat_template_kwargs: { enable_thinking: false }`, `max_completion_tokens: 256`, `response_format: { type: 'json_object' }`, reasoning-only truncation rejection, malformed JSON fallback, provider error handling, and AES-256-GCM key encryption.
