# AGENTS.md — Repository Engineering Conventions

- **Budget**: ₹0 free tier only (Cloudflare Workers, D1, Workers AI, Cron Triggers). Do not add paid services, Docker, Redis, MongoDB, or Elasticsearch.
- **Security**: Never commit `.dev.vars`, `.env`, API keys, raw pilot datasets (`*.zip`, `*.jsonl`), or customer data.
- **Evaluator Contract**: Preserve exact paths and JSON shapes for:
  - `POST /api/eval/conversations`
  - `POST /api/eval/conversations/{id}/messages`
- **TMS Safety**: Never bypass `Idempotency-Key`, D1 rate limiting (≤ 30 req/min), or `GET /v1/pincodes/{pincode}` validation before address updates.
- **AI Guardrails**: Always redact PII before calling Workers AI. Never let AI execute unrestricted TMS calls or promise discounts/refunds/free delivery.
- **Verification**: Always run `npm run typecheck`, `npm test`, `npm run eval`, and `npm run build` after changes. Never report unverified results.
