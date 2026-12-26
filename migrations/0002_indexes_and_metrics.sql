-- Additive, backward-compatible migration for D1 free-tier read/write efficiency
-- Preserves all existing tables and shipment history.

CREATE TABLE IF NOT EXISTS metrics_snapshots (
  tenant_id TEXT PRIMARY KEY,
  metrics_json TEXT NOT NULL,
  computed_at TEXT NOT NULL
);

-- Hot query indexes for dashboard, inbox, shipments pagination, and cron sweeps
CREATE INDEX IF NOT EXISTS idx_shipments_tenant_updated
  ON shipments(tenant_id, updated_at DESC, awb ASC);

CREATE INDEX IF NOT EXISTS idx_shipments_tenant_status_updated
  ON shipments(tenant_id, status, updated_at DESC);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_eval_updated
  ON conversations(tenant_id, is_eval, updated_at DESC, id ASC);

CREATE INDEX IF NOT EXISTS idx_conversations_tenant_eval_state
  ON conversations(tenant_id, is_eval, state);

CREATE INDEX IF NOT EXISTS idx_conversations_reminder_sweep
  ON conversations(tenant_id, is_eval, state, opted_out, human_takeover, reminder_sent_at, created_at);

CREATE INDEX IF NOT EXISTS idx_ai_usage_tenant_provider_created
  ON ai_usage_logs(tenant_id, provider, created_at);
