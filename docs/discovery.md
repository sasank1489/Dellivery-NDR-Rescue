# Discovery Summary — Dellivery NDR Rescue Pilot

*Derived from `client_brief.md`, `kickoff_transcript.md`, `ndr_events.jsonl` (2,000 events), and `sample_conversations.jsonl` (300 conversations) in `1797841775583-dellivery_pack_v1.1.zip`.*

## 1. Problem & Context
- ~18% of Dellivery COD shipments fail on first attempt (NDR).
- A 40-person NDR desk in Gurugram calls customers from spreadsheets, reaching only ~35%—often after couriers already mark shipments for return.
- Each RTO costs brands **₹150–₹200** in two-way freight (midpoint ₹175 used for estimates).

## 2. Users & Stakeholders
| User | Needs |
|---|---|
| **Ritu Malhotra (Head of Last-Mile Ops)** | Rescue rate visibility, cost per rescued shipment (< ₹10), brand trust (no unauthorized promises), RTO reduction. |
| **Fatima (NDR Desk Lead, 40 agents)** | Unified inbox, conversation visibility, instant human takeover, safe manual TMS actions, no customer spam. |
| **Karan (TMS Engineer)** | Respect 30 req/min rate limit, poll paginated feed (`per_page=50`), handle 5xx flakiness, send `Idempotency-Key` on writes, check `/v1/pincodes/{pincode}` before address updates. |
| **End Customers** | Fast, polite chat in **English, Hindi (Devanagari), Hinglish, or Tamil (Tamil script)** with simple confirmations and instant `STOP` opt-out. |

## 3. Existing Dataset Breakdown
- **2,000 NDR events** across 10 brands: The Souled Store (232), Bombay Shaving Co (215), boAt (201), Lenskart Lite (201), Sugar Cosmetics (200), Snitch (199), Wakefit (198), Bewakoof (196), Plum (194), Mamaearth (164).
- **5 Failure Reasons**: `CUSTOMER_NOT_REACHABLE` (757), `ADDRESS_ISSUE` (462), `FUTURE_DELIVERY_REQUESTED` (270), `CUSTOMER_REFUSED` (266), `COD_NOT_READY` (245).
- **Customer preferred languages** in events: `hi` (675), `null` (613), `en` (452), `ta` (260).
- **300 Eval Conversations**: `en` (94), `hinglish` (88), `hi` (69), `ta` (49). Gold actions: `reattempt` (97), `address_update` (55, incl. 11 invalid-pincode rejections), `prepaid` (31), `rto` (26), `no_reply` (21), `close_politely` (20), `redirect` (18), `no_promise` (17), `opt_out` (15).

## 4. Target Success Metrics (4-Week Pilot)
- RTO rate on pilot brands: **31% → < 24%**
- Re-attempt success: **> 70%**
- Median time to resolve: **< 2 hours**
- AI cost per rescued shipment: **< ₹10** (our Workers AI + deterministic hybrid targets ~₹0 on free tier)

## 5. Scope vs Non-Scope
- **In Scope**: Automated NDR polling, multilingual chat agent (EN/HI/Hinglish/TA), TMS write-back with idempotency & reconciliation, pincode serviceability validation, COD-to-prepaid link flow, RTO confirmation, single reminder + escalation, `STOP` suppression, ops console + human takeover, mandatory evaluator endpoints, 300-conversation eval harness.
- **Out of Scope**: Paid outbound voice calling, paid WhatsApp Business API BSP billing, external vector DBs / Redis / Docker microservices, unauthorized discount/refund workflows.

## 6. Constraints & Key Risks
- **₹0 budget**: Cloudflare Workers, D1, Workers AI free tier, Cron Triggers.
- **TMS Flakiness & Rate Limits**: 30 req/min/key, intermittent 429/5xx, risk of double-booking couriers on retries without `Idempotency-Key`.
- **Legal & Compliance**: Zero raw phone numbers or street addresses in third-party LLM prompts or operational logs; persistent `STOP` suppression.
- **Brand Risk**: Strict guardrail forbidding promises of discounts, refunds, or free delivery.
- **Operational Date Rules**: Re-attempts allowed today through +3 days (IST), **excluding Sundays**; slots: `morning`, `afternoon`, `evening`.
