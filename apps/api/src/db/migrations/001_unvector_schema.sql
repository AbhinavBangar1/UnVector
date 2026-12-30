-- UnVector Unified PostgreSQL Schema (Zero-PII Ledger, Auth Workspaces, Governance & Connectors)

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Remove legacy demo customer tables from UnVector's own database
DROP TABLE IF EXISTS app_support_tickets CASCADE;
DROP TABLE IF EXISTS app_orders CASCADE;
DROP TABLE IF EXISTS app_user_audit_log CASCADE;
DROP TABLE IF EXISTS app_users CASCADE;

-- 1. Workspaces & Multi-User RBAC
CREATE TABLE IF NOT EXISTS workspaces (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  pepper_version TEXT NOT NULL DEFAULT 'v1',
  allowed_domain TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE workspaces
  ADD COLUMN IF NOT EXISTS allowed_domain TEXT;

CREATE TABLE IF NOT EXISTS workspace_members (
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  email TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'DPO',
  joined_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (workspace_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_workspace_members_user_id ON workspace_members(user_id);
CREATE INDEX IF NOT EXISTS idx_workspace_members_email ON workspace_members(LOWER(email));

CREATE TABLE IF NOT EXISTS workspace_invites (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'DPO',
  token TEXT NOT NULL UNIQUE,
  invited_by_email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_token ON workspace_invites(token);

-- 2. Dynamic User-Connected Integrations (Credentials encrypted with AES-256-GCM)
CREATE TABLE IF NOT EXISTS integrations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  connector_type TEXT NOT NULL CHECK (
    connector_type IN (
      'POSTGRES', 'UPSTASH_VECTOR', 'HUBSPOT_CRM', 'R2_LOGS',
      'STRIPE', 'POSTHOG', 'AWS_S3', 'SUPABASE_STORAGE', 'CUSTOM_WEBHOOK'
    )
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

-- 3. Policy & Retention Rules (15 compliance categories)
CREATE TABLE IF NOT EXISTS policy_rules (
  rule_id TEXT NOT NULL,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  data_category TEXT NOT NULL,
  condition_text TEXT NOT NULL,
  required_action TEXT NOT NULL CHECK (
    required_action IN ('DELETE', 'REDACT', 'ANONYMIZE', 'RETAIN')
  ),
  requires_approval BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  legal_basis TEXT NOT NULL DEFAULT 'GDPR Art. 17(1)',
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
  origin TEXT NOT NULL DEFAULT 'UI',
  request_idempotency_key TEXT,
  webhook_url TEXT,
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_erasure_jobs_idempotency
  ON erasure_jobs(workspace_id, request_idempotency_key)
  WHERE request_idempotency_key IS NOT NULL;

-- 5. Target DAG Nodes
CREATE TABLE IF NOT EXISTS target_nodes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  integration_id UUID REFERENCES integrations(id) ON DELETE SET NULL,
  store_type TEXT NOT NULL CHECK (
    store_type IN (
      'POSTGRES', 'UPSTASH_VECTOR', 'HUBSPOT_CRM', 'R2_LOGS',
      'STRIPE', 'POSTHOG', 'AWS_S3', 'SUPABASE_STORAGE', 'CUSTOM_WEBHOOK'
    )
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

-- 9. Ed25519 Signed Compliance Receipts & Signing Keys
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

CREATE TABLE IF NOT EXISTS signing_keys (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  key_id TEXT NOT NULL,
  algorithm TEXT NOT NULL DEFAULT 'Ed25519',
  public_key_pem TEXT NOT NULL,
  fingerprint_sha256 TEXT NOT NULL,
  certs_signed INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'RETIRED')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, key_id)
);

CREATE INDEX IF NOT EXISTS idx_signing_keys_workspace ON signing_keys(workspace_id, created_at DESC);

-- 10. Webhook Re-Population Guards & Async Verification Tasks
CREATE TABLE IF NOT EXISTS webhook_erasure_guards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  subject_hash TEXT NOT NULL,
  store_type TEXT NOT NULL,
  external_id_hash TEXT NOT NULL,
  blocked_repopulations INTEGER NOT NULL DEFAULT 0,
  guarded_until TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (workspace_id, store_type, external_id_hash)
);

CREATE INDEX IF NOT EXISTS idx_webhook_guards_subject ON webhook_erasure_guards(subject_hash);

CREATE TABLE IF NOT EXISTS async_verification_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES erasure_jobs(id) ON DELETE CASCADE,
  node_id UUID NOT NULL REFERENCES target_nodes(id) ON DELETE CASCADE,
  store_type TEXT NOT NULL,
  poll_token TEXT NOT NULL,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'PENDING' CHECK (
    status IN ('PENDING', 'VERIFIED_ABSENT', 'EXPIRED')
  ),
  next_poll_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_async_verify_job ON async_verification_tasks(job_id);

CREATE TABLE IF NOT EXISTS developer_api_keys (
  id TEXT PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  masked_key TEXT NOT NULL,
  key_hash TEXT NOT NULL UNIQUE,
  encrypted_key TEXT,
  request_count INTEGER NOT NULL DEFAULT 0,
  last_used_at TIMESTAMPTZ,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_developer_api_keys_ws
  ON developer_api_keys(workspace_id, created_at DESC)
  WHERE revoked_at IS NULL;

-- 11. Bootstrap Default Workspace & 15 Compliance Policy Rules
INSERT INTO workspaces (id, name, slug, pepper_version)
VALUES ('00000000-0000-0000-0000-000000000001'::uuid, 'Acme Corp.', 'acme-prod', 'v1')
ON CONFLICT DO NOTHING;

INSERT INTO policy_rules (rule_id, workspace_id, data_category, condition_text, required_action, requires_approval, is_active, legal_basis)
VALUES
  ('rule_01', '00000000-0000-0000-0000-000000000001'::uuid, 'USER_PROFILE', 'Always', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_02', '00000000-0000-0000-0000-000000000001'::uuid, 'SECONDARY_IDENTIFIER', 'Always', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_03', '00000000-0000-0000-0000-000000000001'::uuid, 'SEARCH_INDEX_ENTRY', 'Always', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_04', '00000000-0000-0000-0000-000000000001'::uuid, 'CACHE_ENTRY', 'Always', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_05', '00000000-0000-0000-0000-000000000001'::uuid, 'SUPPORT_MESSAGE', 'Conversation contains shared customer, agent, or order context that must be retained', 'REDACT', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_06', '00000000-0000-0000-0000-000000000001'::uuid, 'SUPPORT_ATTACHMENT', 'Attachment belongs only to the deletion subject', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_07', '00000000-0000-0000-0000-000000000001'::uuid, 'ANALYTICS_PROFILE', 'Record is still attributable to a user', 'ANONYMIZE', FALSE, TRUE, 'CCPA Sec. 1798.105 / GDPR Art. 17(1)'),
  ('rule_08', '00000000-0000-0000-0000-000000000001'::uuid, 'PRODUCT_TELEMETRY', 'Record is still attributable to a user', 'ANONYMIZE', FALSE, TRUE, 'CCPA Sec. 1798.105 / GDPR Art. 17(1)'),
  ('rule_09', '00000000-0000-0000-0000-000000000001'::uuid, 'USER_EXPORT', 'Always', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_10', '00000000-0000-0000-0000-000000000001'::uuid, 'MARKETING_PROFILE', 'Always', 'DELETE', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_11', '00000000-0000-0000-0000-000000000001'::uuid, 'EMAIL_DELIVERY_LOG', 'Log contains a user email address', 'REDACT', FALSE, TRUE, 'GDPR Art. 17(1)'),
  ('rule_12', '00000000-0000-0000-0000-000000000001'::uuid, 'SECURITY_AUDIT_LOG', 'Record is within the supplied retention period (e.g., 7-yr statutory tax/audit)', 'RETAIN', TRUE, TRUE, 'GDPR Art. 17(3)(b) Statutory Tax'),
  ('rule_13', '00000000-0000-0000-0000-000000000001'::uuid, 'LEGAL_HOLD_RECORD', 'A supplied legal hold or open Stripe dispute is active', 'RETAIN', TRUE, TRUE, 'GDPR Art. 17(3)(e) Legal Claim'),
  ('rule_14', '00000000-0000-0000-0000-000000000001'::uuid, 'BACKUP_ARCHIVE', 'Restore access can be blocked via webhook/restore guard', 'RETAIN', FALSE, TRUE, 'GDPR Art. 17(2) Anti-Reingestion'),
  ('rule_15', '00000000-0000-0000-0000-000000000001'::uuid, 'ACCOUNT_TOMBSTONE', 'Account is deleted and only a stable internal user_id is needed for retained refs', 'REDACT', FALSE, TRUE, 'GDPR Art. 17(1)')
ON CONFLICT (workspace_id, rule_id) DO NOTHING;

-- Clean up legacy numbered migration records
DELETE FROM schema_migrations WHERE filename <> '001_unvector_schema.sql';
