# AI Usage Log

This document records actual AI usage during development and live runtime verification of **Dellivery NDR Rescue**.

## 1. Runtime AI Architecture & Verified Live Telemetry
- **Provider**: Cloudflare Workers AI (`workers_ai`, free-tier binding `AI`).
- **Model**: `@cf/google/gemma-4-26b-a4b-it` (replaced `@cf/meta/llama-3.1-8b-instruct`, officially deprecated on May 30, 2026).
- **Configuration**: `chat_template_kwargs: { enable_thinking: false }`, `max_completion_tokens: 256`, `response_format: { type: 'json_object' }`, `temperature: 0`, `stream: false`.
- **Verified Live D1 Telemetry** (Version `5f2e05ee-6526-4d11-9a09-731f9fc14503`):
  - `provider`: `workers_ai`
  - `model`: `@cf/google/gemma-4-26b-a4b-it`
  - `status`: `ok`
  - `tokens_in`: `124`
  - `tokens_out`: `7`
  - `latency_ms`: `644`
- **Before Fix (Gemma 4 default thinking mode)**:
  - `status`: `fallback`, `tokens_in`: `122`, `tokens_out`: `120`, `latency_ms`: `2745` (truncated reasoning output; never treated as executable intent).
- **When Invoked (Hybrid Fast-Path)**:
  - Deterministic rules handle unambiguous multilingual intents (`reattempt`, address parsing, pincode checks, `STOP`, abuse, discount/refund guardrails, confirmations) at **0 tokens / ₹0**.
  - Workers AI is invoked **only** when the deterministic extractor returns `ambiguous`, after `redactPiiForLlm()` and `detectPromptInjection()`.
- **Safety Controls**:
  - Daily free-tier request cap (`AI_DAILY_REQUEST_LIMIT`, default 500/day).
  - Full deterministic fallback on outage, malformed/truncated output, missing binding, or quota exhaustion.
  - Honest status telemetry (`ok` | `fallback` | `quota_exceeded` | `error` | `skipped`).
  - AI never directly invokes TMS HTTP endpoints or treats `reasoning_content` as executable intent.

## 2. Evaluation Harness AI Usage
- The repeatable 300-conversation evaluation harness (`npm run eval`) runs against the deterministic hybrid path (`useWorkersAi: false`) in simulated TMS mode to avoid consuming free-tier quota or introducing nondeterminism: **0 external LLM calls, ₹0.00 cost**.

## 3. AI-Assisted Development Tools
- **Google Antigravity (Gemini Helium Medium)**: Project scaffolding, TypeScript implementation, automated test suites, bug fixes, and documentation.
- **ChatGPT**: Architecture review, integration troubleshooting, and deployment guidance.
- All requirements, live TMS sandbox contracts (`https://d2fx6o52qv8n2b.cloudfront.net`), and pilot pack contents were inspected directly before implementation. No fabricated metrics, hidden-test claims, or secrets were introduced.
