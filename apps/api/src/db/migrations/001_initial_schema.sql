-- UnVector Initial PostgreSQL Schema (Supabase Compatible)
-- Separates zero-PII orchestration ledger tables from target application data tables.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Workspaces
CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  pepper_version TEXT NOT NULL DEFAULT 'v1',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Dynamic User-Connected Integrations (Credentials encrypted with AES-256-GCM)
CREATE TABLE IF NOT EXISTS integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  connector_type TEXT NOT NULL CHECK (
    connector_type IN ('POSTGRES', 'UPSTASH_VECTOR', 'HUBSPOT_CRM', 'R2_LOGS', 'CUSTOM_WEBHOOK')
  ),
  endpoint TEXT,
  lookup_key TEXT NOT NULL DEFAULT 'subject_hash',
  default_policy TEXT NOT NULL DEFAULT 'ERASE' CHECK (
    default_policy IN ('ERASE', 'ANONYMIZE_RETAIN', 'HOLD_BLOCKED')
  ),
  encrypted_credentials TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'CONNECTED' CHECK (
    status IN ('CONNECTED', 'ERROR', 'DISABLED')
  ),
  last_latency_ms INTEGER,
  last_tested_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_integrations_workspace ON integrations(workspace_id);

-- 3. Policy & Deletion Rules (Aligned with 15 Northstar compliance categories)
CREATE TABLE IF NOT EXISTS policy_rules (
  rule_id TEXT NOT NULL,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  data_category TEXT NOT NULL,
  condition_text TEXT NOT NULL,
  required_action TEXT NOT NULL CHECK (
    required_action IN ('DELETE', 'REDACT', 'ANONYMIZE', 'RETAIN')
  ),
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, rule_id)
);

-- 4. Erasure Jobs (Zero-PII: stores only HMAC-SHA256 subject_hash + identifier_type)
CREATE TABLE IF NOT EXISTS erasure_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  subject_hash TEXT NOT NULL,
  identifier_type TEXT NOT NULL CHECK (
    identifier_type IN ('EMAIL', 'USER_ID', 'PHONE', 'EXTERNAL_ID')
  ),
  jurisdiction TEXT NOT NULL DEFAULT 'GDPR_ART_17',
  chaos_profile TEXT NOT NULL DEFAULT 'NONE',
  state TEXT NOT NULL CHECK (
    state IN ('INGESTED', 'DISCOVERED', 'POLICY_GATED', 'EXECUTING', 'VERIFYING', 'QUARANTINED', 'CERTIFIED')
  ),
  discovered_count INTEGER NOT NULL DEFAULT 0,
  hitl_approved_by_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_erasure_jobs_subject_hash ON erasure_jobs(subject_hash);
CREATE INDEX IF NOT EXISTS idx_erasure_jobs_workspace_created ON erasure_jobs(workspace_id, created_at DESC);

-- 5. Target DAG Nodes
CREATE TABLE IF NOT EXISTS target_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  integration_id UUID REFERENCES integrations(id) ON DELETE SET NULL,
  store_type TEXT NOT NULL CHECK (
    store_type IN ('POSTGRES', 'UPSTASH_VECTOR', 'HUBSPOT_CRM', 'R2_LOGS', 'CUSTOM_WEBHOOK')
  ),
  entity_name TEXT NOT NULL,
  data_category TEXT NOT NULL,
  record_count INTEGER NOT NULL DEFAULT 0,
  depends_on_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  policy_action TEXT NOT NULL CHECK (
    policy_action IN ('ERASE', 'ANONYMIZE_RETAIN', 'HOLD_BLOCKED')
  ),
  policy_reason TEXT NOT NULL,
  status TEXT NOT NULL CHECK (
    status IN ('PENDING', 'AWAITING_APPROVAL', 'EXECUTING', 'MUTATED', 'VERIFIED_EMPTY', 'RETAINED', 'HELD', 'QUARANTINED')
  ),
  idempotency_key TEXT NOT NULL,
  retry_count INTEGER NOT NULL DEFAULT 0,
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  approved_by_hash TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_target_nodes_job ON target_nodes(job_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_target_nodes_idempotency ON target_nodes(idempotency_key);

-- 6. Idempotency Deduplication Store
CREATE TABLE IF NOT EXISTS idempotency_records (
  idempotency_key TEXT PRIMARY KEY,
  job_id UUID NOT NULL REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  node_id UUID NOT NULL REFERENCES target_nodes(id) ON DELETE CASCADE,
  response_hash TEXT NOT NULL,
  completed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 7. Tamper-Evident Agent Trace Hash Chain (Zero-PII)
CREATE TABLE IF NOT EXISTS agent_traces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  node_id UUID REFERENCES target_nodes(id) ON DELETE SET NULL,
  agent_role TEXT NOT NULL,
  tool_scope TEXT NOT NULL CHECK (tool_scope IN ('INGEST', 'READ_ONLY', 'WRITE_SCOPED')),
  attempt_id TEXT NOT NULL,
  summary TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  output_hash TEXT NOT NULL,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  prev_trace_hash TEXT NOT NULL,
  trace_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_agent_traces_job_created ON agent_traces(job_id, created_at ASC);

-- 8. Failed Verifications / Quarantine Queue
CREATE TABLE IF NOT EXISTS quarantine_items (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  node_id UUID NOT NULL REFERENCES target_nodes(id) ON DELETE CASCADE,
  store_type TEXT NOT NULL,
  entity_name TEXT NOT NULL,
  failure_code TEXT NOT NULL,
  diagnostic_summary TEXT NOT NULL,
  residual_count INTEGER NOT NULL DEFAULT 0,
  similarity_score DOUBLE PRECISION,
  resolution_note TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_quarantine_job ON quarantine_items(job_id);

-- 9. Ed25519 Signed Compliance Receipts
CREATE TABLE IF NOT EXISTS signed_receipts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL UNIQUE REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  subject_hash TEXT NOT NULL,
  merkle_root TEXT NOT NULL,
  signature_ed25519 TEXT NOT NULL,
  public_key_id TEXT NOT NULL,
  public_key_pem TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  zero_pii_verified BOOLEAN NOT NULL DEFAULT TRUE,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- TARGET APPLICATION TABLES (Live Relational Customer Data in Supabase)
-- ============================================================================

CREATE TABLE IF NOT EXISTS app_users (
  user_id TEXT PRIMARY KEY,
  name TEXT,
  email TEXT,
  phone TEXT,
  email_hash TEXT,
  legal_hold BOOLEAN NOT NULL DEFAULT FALSE,
  legal_hold_reason TEXT,
  tombstoned_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_users_email ON app_users(LOWER(email));
CREATE INDEX IF NOT EXISTS idx_app_users_phone ON app_users(phone);
CREATE INDEX IF NOT EXISTS idx_app_users_email_hash ON app_users(email_hash);

CREATE TABLE IF NOT EXISTS app_user_audit_log (
  audit_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event_time TIMESTAMPTZ NOT NULL,
  field_name TEXT NOT NULL,
  old_value TEXT,
  new_value TEXT
);

CREATE INDEX IF NOT EXISTS idx_app_audit_user ON app_user_audit_log(user_id);
CREATE INDEX IF NOT EXISTS idx_app_audit_old_val ON app_user_audit_log(LOWER(old_value));

CREATE TABLE IF NOT EXISTS app_orders (
  order_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  total_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'USD',
  tax_year INTEGER NOT NULL,
  dispute_hold BOOLEAN NOT NULL DEFAULT FALSE,
  anonymized_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_orders_user ON app_orders(user_id);

CREATE TABLE IF NOT EXISTS app_support_tickets (
  ticket_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  subject_line TEXT NOT NULL,
  body_text TEXT NOT NULL,
  attachment_name TEXT,
  redacted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_tickets_user ON app_support_tickets(user_id);
