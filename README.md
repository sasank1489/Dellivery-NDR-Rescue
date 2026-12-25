# Dellivery NDR Rescue — India AI Open Round 2

A complete, live-deployed, **₹0 free-tier** NDR rescue platform built on **Cloudflare Workers, Hono, D1, Workers AI (`@cf/google/gemma-4-26b-a4b-it`), Cron Triggers, React, Vite, TypeScript, and Tailwind CSS**.

- **Live Deployment**: https://dellivery-ndr-rescue.sasank-ndrescue.workers.dev
- **GitHub Repository**: https://github.com/sasank1489/Dellivery-NDR-Rescue (commit `5437c0f`)
- **Production Version ID**: `61e05f91-b6be-423b-aecb-d1b9f493759b`

## Verified Production Status
- Incognito access and ops console authentication verified (no hardcoded credentials in production bundle or login page).
- Both mandatory evaluator endpoints verified live on the public deployment.
- All 5 core TMS actions verified via live sandbox workflows, including:
  - Reschedule independently confirmed as `REATTEMPT_SCHEDULED` for `2026-12-26 evening` with **one** matching timeline event.
  - Natural-language address update updating `address_city`/`address_pincode` after TMS confirmation.
  - Prepaid conversion updating `payment_mode` to `PREPAID`.
- Live conversation switching (no stale flash), pagination, and persisted evaluation dashboard verified.
- Live Cloudflare Workers AI inference verified through remote D1 telemetry: `provider = workers_ai`, `model = @cf/google/gemma-4-26b-a4b-it`, `status = ok`, `tokens_in = 124`, `tokens_out = 7`, `latency_ms = 644`.
- Automated checks: TypeScript **0 errors**, Vitest **49/49** (baseline 45 + 4 new controlled concurrency/auth tests), supplied conversation eval **300/300** (simulated TMS mode), Playwright E2E **4/4**, production Vite build **passed**.

> **Scope note**: These results verify the live sandbox deployment and simulated evaluation harness. They do **not** claim hidden-test accuracy, confirmed physical deliveries, sustained polling SLA compliance, or real-world RTO reductions (which remain 4-week pilot rollout targets).

## Features & Status
- **TMS Integration** (`src/server/tms/`): Real sandbox client + local mock adapter, D1-backed ≤30 req/min rate limiting, exponential backoff + jitter on 429/5xx/network errors, persistent `Idempotency-Key` deduplication, lost-response reconciliation via `GET /v1/shipments/{awb}`, bounded multi-page polling (`per_page=50`, `maxPages=4`), and live pincode serviceability validation.
- **Multilingual Hybrid AI Agent** (`src/server/agent/`): English, Hindi (Devanagari), Hinglish, and Tamil (Tamil script) across all 5 NDR failure categories (`CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, `FUTURE_DELIVERY_REQUESTED`, `CUSTOMER_REFUSED`, `COD_NOT_READY`). Explicit confirmations, IST date validation (today..+3 days, no Sundays), `STOP` opt-out suppression, single reminder + escalation cron, abuse polite closure, no-promise guardrail, PII redaction, prompt-injection defense, and Workers AI free-tier fallback (`@cf/google/gemma-4-26b-a4b-it`).
- **Mandatory Evaluator Endpoints** (`src/server/routes/eval.ts`): Flag-gated (`EVAL_ENDPOINTS_ENABLED`), unauthenticated, tenant-isolated, AES-256-GCM encrypted key persistence.
- **Operations Console & Customer Chat** (`src/client/`): Responsive dashboard, shipment management with search/filters, shipment detail timeline + idempotency audit log, conversation inbox with human takeover & manual actions, original WhatsApp-style customer chat simulator, evaluation analytics, and brand configuration.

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

## Ops Console Authentication
- For **local mock development**, configure `DEMO_OPS_EMAIL` and `DEMO_OPS_PASSWORD` in your local `.dev.vars` (copied from `.env.example`, never committed).
- For the **live deployment**, production credentials are stored as Cloudflare Worker secrets and should be shared **privately** with evaluators if requested.

## TMS Sandbox Configuration
- Base URL: `https://d2fx6o52qv8n2b.cloudfront.net`
- Create a sandbox tenant key: `POST /v1/sandbox/tenants` with `{"name": "Your Tenant"}`
- Set `TMS_MODE=real` and supply `TMS_API_KEY` via `.dev.vars` (local) or `npx wrangler secret put TMS_API_KEY` (prod). Never commit keys.

## Mandatory Evaluator Endpoints
Controlled by `EVAL_ENDPOINTS_ENABLED=true`. Does not require ops console login.

**1. Start conversation**
```http
POST /api/eval/conversations
Content-Type: application/json

{ "awb": "shipment-awb", "tms_api_key": "tenant-api-key" }
```
Response:
```json
{ "conversation_id": "evc_...", "messages": [{ "text": "Agent opening message" }] }
```

**2. Send customer message**
```http
POST /api/eval/conversations/{id}/messages
Content-Type: application/json

{ "text": "customer message" }
```
Response:
```json
{ "messages": [{ "text": "Agent response" }] }
```

## Test & Verification Commands
```powershell
npm run typecheck      # TypeScript validation
npm test               # Vitest unit + integration tests (35 tests across 5 files)
npm run eval           # 300-conversation evaluation harness (simulated TMS state)
npm run build          # Production Vite build
npm run test:e2e       # Playwright browser tests
npm run smoke:ai       # Workers AI integration, PII redaction & quota smoke test
npm run smoke:sandbox  # Small real-TMS smoke test
```

## Engineering Lessons Fixed During Live Verification
1. **Cloudflare `workerd` `Illegal invocation` on detached `fetch`**: Storing native `fetch` on a class property (`this.fetchImpl = opts.fetchImpl ?? fetch`) and calling `this.fetchImpl(...)` bound `this` to `RealTmsClient`, which `workerd` rejects. Fixed with a bound wrapper `(input, init) => globalThis.fetch(input, init)` and local invocation plus a strict receiver-checking regression test.
2. **Deprecated Workers AI model**: `@cf/meta/llama-3.1-8b-instruct` was deprecated on May 30, 2026, causing live calls to error silently into deterministic fallback (`0/10,000` neurons). Replaced with `@cf/google/gemma-4-26b-a4b-it` and honest `ai_usage_logs` status tracking (`ok` | `fallback` | `quota_exceeded` | `error` | `skipped`).
3. **Gemma 4 reasoning-token truncation**: Default thinking tokens exhausted `max_tokens: 120`, yielding empty content (`status=fallback`, `tokens_out=120`, `latency_ms=2745`). Fixed with `chat_template_kwargs: { enable_thinking: false }`, `max_completion_tokens: 256`, and `response_format: { type: 'json_object' }`, dropping live inference to `tokens_out=7` and `latency_ms=644` with `status=ok`.

## Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — Architecture diagram, D1 data model, state machine, idempotency, PII protection
- [docs/discovery.md](docs/discovery.md) — Discovery summary from actual pilot pack
- [docs/deployment.md](docs/deployment.md) — Windows PowerShell Cloudflare setup & deployment commands
- [docs/testing.md](docs/testing.md) — Verified live & simulated test results
- [docs/ai-usage-log.md](docs/ai-usage-log.md) — AI usage, live telemetry & free-tier controls
- [docs/walkthrough.md](docs/walkthrough.md) — 20-minute walkthrough Q&A & engineering lessons
- [docs/final-verification.md](docs/final-verification.md) — Full M1–M6, G1–G2 & bonus audit

## Free-Tier Limitations & Notes
- Cloudflare Workers Free Tier CPU/request limits apply; Cron polling runs every **5 minutes** in bounded batches of up to **4 pages × 50 NDRs (200 NDRs/run = 2,400/hr)** plus 25 reminder checks per run.
- Outbound voice calling is intentionally excluded to stay strictly within ₹0 budget.
- Raw pilot datasets (`*.zip`, `*.jsonl`), `.dev.vars`, and `.env` are gitignored and must never be committed.
