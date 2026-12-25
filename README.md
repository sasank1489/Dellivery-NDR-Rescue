# Dellivery NDR Rescue — India AI Open Round 2

A complete, deployment-ready, **₹0 free-tier** NDR rescue platform built on **Cloudflare Workers, Hono, D1, Workers AI, Cron Triggers, React, Vite, TypeScript, and Tailwind CSS**.

## Features & Status
- **TMS Integration** (`src/server/tms/`): Real sandbox client + local mock adapter, D1-backed ≤30 req/min rate limiting, exponential backoff + jitter on 429/5xx, persistent `Idempotency-Key` deduplication, lost-response reconciliation via `GET /v1/shipments/{awb}`, paginated polling (`per_page=50`), and live pincode serviceability validation.
- **Multilingual Hybrid AI Agent** (`src/server/agent/`): English, Hindi (Devanagari), Hinglish, and Tamil (Tamil script) across all 5 NDR failure categories (`CUSTOMER_NOT_REACHABLE`, `ADDRESS_ISSUE`, `FUTURE_DELIVERY_REQUESTED`, `CUSTOMER_REFUSED`, `COD_NOT_READY`). Explicit confirmations, IST date validation (today..+3 days, no Sundays), `STOP` opt-out suppression, single reminder + escalation, abuse polite closure, no-promise guardrail, PII redaction, prompt-injection defense, and Workers AI free-tier fallback.
- **Mandatory Evaluator Endpoints** (`src/server/routes/eval.ts`): Flag-gated (`EVAL_ENDPOINTS_ENABLED`), unauthenticated, tenant-isolated, AES-256-GCM encrypted key persistence.
- **Operations Console & Customer Chat** (`src/client/`): Responsive dashboard, shipment management with search/filters, shipment detail timeline + idempotency audit log, conversation inbox with human takeover & manual actions, WhatsApp-style original customer chat simulator, evaluation analytics, and brand configuration.
- **300-Conversation Eval Harness & Tests**: `scripts/run-eval.ts`, Vitest unit/integration tests, and Playwright E2E tests.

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

## Demo Login (Local Development)
- **Email**: `ops@dellivery.local`
- **Password**: `dellivery-demo-2026`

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
npm test               # Vitest unit + integration tests (33 tests across 5 files)
npm run eval           # 300-conversation evaluation harness (validates TMS shipment state)
npm run build          # Production Vite build
npm run test:e2e       # Playwright browser tests
npm run smoke:ai       # Workers AI integration, PII redaction & quota smoke test
npm run smoke:sandbox  # Optional small real-TMS smoke test
```

## Documentation
- [ARCHITECTURE.md](ARCHITECTURE.md) — Architecture diagram, D1 data model, state machine, idempotency, PII protection
- [docs/discovery.md](docs/discovery.md) — Discovery summary from actual pilot pack
- [docs/deployment.md](docs/deployment.md) — Exact Windows PowerShell Cloudflare setup & deployment commands
- [docs/testing.md](docs/testing.md) — Actual test & 300-conversation evaluation results
- [docs/ai-usage-log.md](docs/ai-usage-log.md) — AI usage & free-tier controls
- [docs/walkthrough.md](docs/walkthrough.md) — 20-minute walkthrough Q&A
- [docs/final-verification.md](docs/final-verification.md) — Full M1–M6, G1–G2 & bonus audit

## Free-Tier Limitations & Notes
- Cloudflare Workers Free Tier CPU/request limits apply; Cron polling runs every **5 minutes** in bounded batches of up to **4 pages × 50 NDRs (200 NDRs/run = 2,400/hr)** plus 25 reminder checks per run.
- Steady-state contact latency is **≤ 5 minutes** (well inside the 30-minute SLA); an initial 2,000-NDR backlog drains in ~50 minutes while staying safely below 30 req/min.
- Outbound voice calling is intentionally excluded to stay strictly within ₹0 budget.
- Raw pilot datasets (`*.zip`, `*.jsonl`) and `.dev.vars` are gitignored and must never be committed.
