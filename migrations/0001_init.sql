-- Dellivery NDR Rescue D1 Schema (SQLite / Cloudflare D1)

CREATE TABLE IF NOT EXISTS tenants (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  tms_api_key_enc TEXT,
  tms_key_fingerprint TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS brands (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  name TEXT NOT NULL,
  tone TEXT NOT NULL DEFAULT 'warm_professional',
  allowed_languages TEXT NOT NULL DEFAULT '["en","hi","hinglish","ta"]',
  allowed_actions TEXT NOT NULL DEFAULT '["reattempt","address_update","prepaid","rto","opt_out"]',
  avg_rto_cost_inr INTEGER NOT NULL DEFAULT 175,
  updated_at TEXT NOT NULL,
  UNIQUE(tenant_id, name)
);

CREATE TABLE IF NOT EXISTS shipments (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  ndr_id TEXT,
  brand TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  courier_remark TEXT,
  attempt_no INTEGER NOT NULL DEFAULT 1,
  attempted_at TEXT NOT NULL,
  payment_mode TEXT NOT NULL DEFAULT 'COD',
  cod_amount INTEGER NOT NULL DEFAULT 0,
  customer_name TEXT,
  customer_phone_masked TEXT,
  customer_phone_hash TEXT,
  preferred_language TEXT,
  address_city TEXT,
  address_pincode TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  rescue_action TEXT,
  confirmed_delivery INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, awb)
);

CREATE INDEX IF NOT EXISTS idx_shipments_tenant_status ON shipments(tenant_id, status);
CREATE INDEX IF NOT EXISTS idx_shipments_tenant_brand ON shipments(tenant_id, brand);
CREATE INDEX IF NOT EXISTS idx_shipments_tenant_reason ON shipments(tenant_id, reason_code);

CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  shipment_id TEXT,
  channel TEXT NOT NULL DEFAULT 'webchat',
  is_eval INTEGER NOT NULL DEFAULT 0,
  eval_tms_key_enc TEXT,
  language TEXT NOT NULL DEFAULT 'en',
  state TEXT NOT NULL DEFAULT 'opening_sent',
  pending_action_json TEXT,
  reminder_sent_at TEXT,
  escalated_at TEXT,
  human_takeover INTEGER NOT NULL DEFAULT 0,
  assigned_operator TEXT,
  opted_out INTEGER NOT NULL DEFAULT 0,
  resolved_at TEXT,
  resolution_outcome TEXT,
  last_customer_message_at TEXT,
  last_agent_message_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_awb ON conversations(tenant_id, awb);
CREATE INDEX IF NOT EXISTS idx_conversations_state ON conversations(tenant_id, state);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL,
  tenant_id TEXT NOT NULL,
  sender TEXT NOT NULL, -- 'customer' | 'agent' | 'operator' | 'system'
  body TEXT NOT NULL,
  body_redacted TEXT NOT NULL,
  intent TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (conversation_id) REFERENCES conversations(id)
);

CREATE INDEX IF NOT EXISTS idx_messages_conversation ON messages(conversation_id, created_at);

CREATE TABLE IF NOT EXISTS opt_outs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  phone_hash TEXT,
  source TEXT NOT NULL DEFAULT 'customer_stop',
  created_at TEXT NOT NULL,
  UNIQUE(tenant_id, awb)
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  action TEXT NOT NULL,
  request_payload_json TEXT NOT NULL,
  status TEXT NOT NULL, -- 'in_flight' | 'succeeded' | 'uncertain' | 'failed'
  response_json TEXT,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_idemp_status ON idempotency_keys(tenant_id, status);

CREATE TABLE IF NOT EXISTS rate_limit_windows (
  key_fingerprint TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (key_fingerprint, window_start)
);

CREATE TABLE IF NOT EXISTS sync_state (
  tenant_id TEXT PRIMARY KEY,
  next_page INTEGER NOT NULL DEFAULT 1,
  last_polled_at TEXT,
  last_ndr_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT
);

CREATE TABLE IF NOT EXISTS timeline_events (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  awb TEXT NOT NULL,
  conversation_id TEXT,
  event_type TEXT NOT NULL,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  metadata_json TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_timeline_awb ON timeline_events(tenant_id, awb, created_at);

CREATE TABLE IF NOT EXISTS ai_usage_logs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  conversation_id TEXT,
  provider TEXT NOT NULL, -- 'workers_ai' | 'deterministic_fallback'
  model TEXT NOT NULL,
  tokens_in INTEGER NOT NULL DEFAULT 0,
  tokens_out INTEGER NOT NULL DEFAULT 0,
  estimated_cost_inr REAL NOT NULL DEFAULT 0,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL, -- 'ok' | 'fallback' | 'quota_exceeded' | 'error'
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON ai_usage_logs(tenant_id, created_at);

CREATE TABLE IF NOT EXISTS eval_runs (
  id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  total_cases INTEGER NOT NULL,
  passed_cases INTEGER NOT NULL,
  accuracy REAL NOT NULL,
  report_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);
