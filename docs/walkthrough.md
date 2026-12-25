# 20-Minute Technical Walkthrough Answers

## 1. Why this architecture was selected
A single deployable **Cloudflare Workers + Hono + D1 + Workers AI + React/Vite** stack hits every constraint simultaneously: **₹0 free-tier budget**, zero Docker/Redis/Mongo ops overhead, persistent SQL storage (D1) for state/idempotency/rate-limits, built-in Cron Triggers for bounded polling and single reminders, and clean separation between the AI layer and deterministic TMS mutations.

## 2. How the AI agent works
It is a **hybrid architecture**:
1. **Guardrails first**: Opt-out (`STOP`), prompt-injection detection, abuse closure, and discount/refund refusal run before any state transition or AI call.
2. **Deterministic multilingual extractor**: Parses English, Hindi (Devanagari), Hinglish, and Tamil (Tamil script) for intents, IST dates (`today..+3`, no Sunday), slots, addresses (`line1`, `landmark`, `pincode`), prepaid requests, and RTO intent.
3. **Workers AI fallback**: Only ambiguous messages invoke `@cf/meta/llama-3.1-8b-instruct` with PII redacted and a daily request cap. If AI fails or hits quota, it falls back deterministically.
4. **Explicit confirmation**: No TMS mutation fires until the customer explicitly confirms (`Yes, correct` / `Haan sahi hai` / `हाँ, सही है` / `ஆம், சரி`).

## 3. How double rescheduling is prevented
- Every TMS mutation gets a deterministic **persistent `Idempotency-Key`** (`ndr:{tenant}:{conv}:{action}:{sha256-digest}`).
- Stored in D1 `idempotency_keys` *before* sending the HTTP POST, and passed in the `Idempotency-Key` header to the TMS.
- If the same action is submitted twice, the backend returns the stored result (`deduplicated: true`) without issuing a second POST.

## 4. How lost write responses are reconciled
- If a POST throws a network timeout or socket hang-up after the server may have accepted it, `RealTmsClient` immediately calls `GET /v1/shipments/{awb}` to **read back** the shipment state/timeline.
- If the target state (`reattempt_date`+`slot`, updated `pincode`, `PREPAID`, `rto`, or `opted_out`) is present, it marks the idempotency row `succeeded` (`reconciled: true`).
- Otherwise it marks the row `uncertain`, which the 15-minute Cron Trigger re-checks in bounded batches.

## 5. How customer PII is protected
- Raw phone numbers are masked (`******3210`) in D1 and UI views; hashes are used for lookup.
- `redactPiiForLlm()` strips phone numbers, emails, IDs, street addresses, and pincodes before any LLM prompt.
- Evaluator TMS API keys are encrypted with **AES-256-GCM** using `ENCRYPTION_SECRET` and never returned to clients or logged.

## 6. How to explain a wrong reschedule to the operations head
Walk Ritu through the **Shipment Detail → Timeline & Idempotency Audit Log**:
- Show the exact customer message, extracted date/slot, explicit confirmation message, and `Idempotency-Key` record proving no duplicate occurred.
- Clarify whether it was a customer typo, a parser misclassification (add it to `sample_conversations` regression tests), or a brand rule gap, and show how the human operator immediately corrects it via validated manual action.

## 7. Scope trade-offs
- **Built deeply**: Reliable TMS client, multilingual safety engine, mandatory evaluator endpoints, human takeover inbox, pincode validation, 300-conversation eval harness.
- **Intentionally deferred**: Outbound voice calling (would require paid telephony), external WhatsApp BSP integration (simulated with original web chat), complex microservice queues.

## 8. Week-one rollout metrics
- Rescue action rate vs confirmed delivery rate (tracked separately).
- Median time to resolve (target < 2 hours).
- Duplicate write count (target: 0).
- Opt-out suppression violations (target: 0).
- AI cost per rescued shipment (target < ₹10; free tier ≈ ₹0).
- Human escalation rate & top ambiguous phrasing categories for continuous tuning.
