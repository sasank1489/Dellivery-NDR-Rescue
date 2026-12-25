# Cloudflare Deployment Guide (Windows PowerShell)

All commands use **Windows PowerShell** syntax and operate strictly on Cloudflare's free tier (**₹0 budget**). Do **not** enable paid billing.

## 1. Install Dependencies
```powershell
npm install
```

## 2. Existing Cloudflare Setup (Already Completed by Owner)
The owner has already:
- Authenticated the Wrangler CLI (`npx wrangler whoami`).
- Created the Cloudflare D1 database named **`dellivery-ndr-rescue`**.
- Obtained a verified TMS sandbox API key.

**Do NOT create a second D1 database or sandbox tenant.**

## 3. Locate Existing D1 `database_id` & Update `wrangler.toml`
```powershell
npx wrangler d1 list
```
Copy the `uuid` for `dellivery-ndr-rescue` into `wrangler.toml` under `[[d1_databases]]` (`database_id = "..."`).

## 4. Apply D1 Migrations (Local & Remote)
```powershell
# Local D1 (for wrangler dev)
npm run db:migrate:local

# Remote D1 (dellivery-ndr-rescue)
npm run db:migrate:remote
```

## 5. Polling Capacity & Contact Latency
- Cron schedule: **`*/5 * * * *`** (every 5 minutes).
- Bounded batch size: up to **4 pages × 50 NDRs = 200 NDRs per run** (**2,400 NDRs/hour**).
- Uses only ~4–5 TMS read calls per 5-minute trigger (well under **30 req/min**).
- **Achievable latency**:
  - Steady-state new NDRs: **≤ 5 minutes** to first contact (well inside the 30-minute SLA).
  - Initial 2,000-NDR backlog: drained in **~50 minutes** (10 cron cycles), avoiding free-tier CPU timeouts.

## 5. Configure Local Development Bindings (`.dev.vars`)
```powershell
Copy-Item .env.example .dev.vars
```
Edit `.dev.vars` locally (gitignored — NEVER commit it) and set:
- `TMS_MODE=mock` (or `real` with a sandbox key)
- `ENCRYPTION_SECRET` (32+ random chars)
- `SESSION_SECRET` (32+ random chars)
- `DEMO_OPS_EMAIL` / `DEMO_OPS_PASSWORD`

## 6. Add Production Deployment Secrets
```powershell
npx wrangler secret put ENCRYPTION_SECRET
npx wrangler secret put SESSION_SECRET
npx wrangler secret put DEMO_OPS_PASSWORD
# Optional default TMS key (evaluator endpoints accept per-request keys securely):
npx wrangler secret put TMS_API_KEY
```

## 7. Run Local Development Server
Terminal 1 (Worker backend + local D1):
```powershell
npm run dev:worker
```
Terminal 2 (React/Vite frontend with proxy to `:8787`):
```powershell
npm run dev
```

## 8. Run Automated Tests, Eval Harness & Build
```powershell
npm run typecheck
npm test
npm run eval
npm run build
npm run test:e2e
```

## 9. Optional Real TMS Sandbox Smoke Test (respects 30 req/min)
```powershell
npm run smoke:sandbox
npm run smoke:ai
```

## 10. Deploy When Ready (Owner Action)
```powershell
npm run deploy
```

## Required Environment Variables & Bindings
| Name | Type | Source / Purpose |
|---|---|---|
| `DB` | D1 Binding | `wrangler d1 create dellivery-ndr-db` — persistent relational store |
| `AI` | Workers AI Binding | Enabled via `[ai]` in `wrangler.toml` — free-tier LLM fallback |
| `ASSETS` | Static Assets Binding | Serves compiled React SPA from `dist/client` |
| `TMS_MODE` | Var | `mock` (local/tests) or `real` (live sandbox) |
| `TMS_BASE_URL` | Var | `https://d2fx6o52qv8n2b.cloudfront.net` |
| `TMS_API_KEY` | Secret (optional) | From `POST /v1/sandbox/tenants` for background polling |
| `EVAL_ENDPOINTS_ENABLED` | Var | `true` to enable `/api/eval/*`, `false` to disable |
| `ENCRYPTION_SECRET` | Secret | 32+ char random string for AES-256-GCM encryption of eval TMS keys |
| `SESSION_SECRET` | Secret | 32+ char random string for HMAC-SHA256 ops session tokens |
| `DEMO_OPS_EMAIL` | Var/Secret | Demo ops console email |
| `DEMO_OPS_PASSWORD` | Secret | Demo ops console password |
| `AI_ENABLED` | Var | `true` or `false` master toggle for Workers AI |
| `AI_DAILY_REQUEST_LIMIT` | Var | Free-tier daily call ceiling (default `500`) |
| `AI_ESTIMATED_COST_PER_1K_NEURONS_INR` | Var | Cost multiplier for analytics (default `0.0` free tier) |
