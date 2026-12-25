# AI Usage Log

This document records actual AI usage during development and runtime of **Dellivery NDR Rescue**.

## 1. Runtime AI Architecture
- **Provider**: Cloudflare Workers AI (free tier binding `AI`).
- **Model**: `@cf/meta/llama-3.1-8b-instruct`.
- **When invoked**: Hybrid fast-path design.
  - Deterministic rules handle unambiguous multilingual intents (re-attempts, address parsing, pincode checks, `STOP`, abuse, discount/refund guardrails, confirmations) at **0 tokens / ₹0**.
  - Workers AI is invoked **only** when the deterministic extractor returns `ambiguous`, after passing through `redactPiiForLlm()` and `detectPromptInjection()`.
- **Safety Controls**:
  - Daily free-tier request cap (`AI_DAILY_REQUEST_LIMIT`, default 500/day).
  - Full deterministic fallback on outage, missing binding, or quota exhaustion.
  - AI never directly invokes TMS HTTP endpoints; all mutations go through Zod-validated, allowlisted backend handlers with explicit customer confirmation and persistent idempotency keys.
- **PII Protection**: Raw phone numbers, emails, Aadhaar-like numbers, street addresses, and pincodes are redacted before any Workers AI prompt.

## 2. Evaluation Harness AI Usage
- The repeatable 300-conversation evaluation harness (`npm run eval`) runs against the deterministic hybrid path with `useWorkersAi: false` to avoid burning free-tier quota or introducing nondeterminism. Exact AI call count and estimated INR cost are reported honestly in `eval-report.json` and `docs/testing.md`.

## 3. Development Assistance
- Built with Antigravity (AI coding assistant) for scaffolding, TypeScript implementation, test authoring, and documentation.
- All requirements, API contracts (`https://d2fx6o52qv8n2b.cloudfront.net`), and pilot pack contents were inspected directly before implementation.
- No fake API endpoints, fabricated test results, or fabricated production metrics were introduced.
