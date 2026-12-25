-- Migration 002: Extend connector types for Stripe, PostHog, and AWS S3,
-- add webhook re-population guards & async verification tasks,
-- and seed default workspace + 15 Northstar compliance policy rules.

ALTER TABLE integrations
  DROP CONSTRAINT IF EXISTS integrations_connector_type_check;

ALTER TABLE integrations
  ADD CONSTRAINT integrations_connector_type_check CHECK (
    connector_type IN (
      'POSTGRES',
      'UPSTASH_VECTOR',
      'HUBSPOT_CRM',
      'R2_LOGS',
      'STRIPE',
      'POSTHOG',
      'AWS_S3',
      'CUSTOM_WEBHOOK'
    )
  );

ALTER TABLE target_nodes
  DROP CONSTRAINT IF EXISTS target_nodes_store_type_check;

ALTER TABLE target_nodes
  ADD CONSTRAINT target_nodes_store_type_check CHECK (
    store_type IN (
      'POSTGRES',
      'UPSTASH_VECTOR',
      'HUBSPOT_CRM',
      'R2_LOGS',
      'STRIPE',
      'POSTHOG',
      'AWS_S3',
      'CUSTOM_WEBHOOK'
    )
  );

-- Webhook Re-Population Guards (blocks delayed Stripe/CRM webhooks from recreating erased users)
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

-- Async Verification Tasks (tracks PostHog 202 Accepted queued deletions until verified absent)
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

-- Bootstrap Default Workspace
INSERT INTO workspaces (id, name, slug, pepper_version)
VALUES (
  '00000000-0000-0000-0000-000000000001',
  'Acme Corp.',
  'acme-prod',
  'v1'
)
ON CONFLICT (slug) DO NOTHING;

-- Seed 15 Enterprise Policy Rules (from Northstar deletion_rules.csv)
INSERT INTO policy_rules (rule_id, workspace_id, data_category, condition_text, required_action, requires_approval)
VALUES
  ('rule_01', '00000000-0000-0000-0000-000000000001', 'USER_PROFILE', 'Always', 'DELETE', FALSE),
  ('rule_02', '00000000-0000-0000-0000-000000000001', 'SECONDARY_IDENTIFIER', 'Always', 'DELETE', FALSE),
  ('rule_03', '00000000-0000-0000-0000-000000000001', 'SEARCH_INDEX_ENTRY', 'Always', 'DELETE', FALSE),
  ('rule_04', '00000000-0000-0000-0000-000000000001', 'CACHE_ENTRY', 'Always', 'DELETE', FALSE),
  ('rule_05', '00000000-0000-0000-0000-000000000001', 'SUPPORT_MESSAGE', 'Conversation contains shared customer, agent, or order context that must be retained', 'REDACT', FALSE),
  ('rule_06', '00000000-0000-0000-0000-000000000001', 'SUPPORT_ATTACHMENT', 'Attachment belongs only to the deletion subject', 'DELETE', FALSE),
  ('rule_07', '00000000-0000-0000-0000-000000000001', 'ANALYTICS_PROFILE', 'Record is still attributable to a user', 'ANONYMIZE', FALSE),
  ('rule_08', '00000000-0000-0000-0000-000000000001', 'PRODUCT_TELEMETRY', 'Record is still attributable to a user', 'ANONYMIZE', FALSE),
  ('rule_09', '00000000-0000-0000-0000-000000000001', 'USER_EXPORT', 'Always', 'DELETE', FALSE),
  ('rule_10', '00000000-0000-0000-0000-000000000001', 'MARKETING_PROFILE', 'Always', 'DELETE', FALSE),
  ('rule_11', '00000000-0000-0000-0000-000000000001', 'EMAIL_DELIVERY_LOG', 'Log contains a user email address', 'REDACT', FALSE),
  ('rule_12', '00000000-0000-0000-0000-000000000001', 'SECURITY_AUDIT_LOG', 'Record is within the supplied retention period (e.g., 7-yr statutory tax/audit)', 'RETAIN', TRUE),
  ('rule_13', '00000000-0000-0000-0000-000000000001', 'LEGAL_HOLD_RECORD', 'A supplied legal hold or open Stripe dispute is active', 'RETAIN', TRUE),
  ('rule_14', '00000000-0000-0000-0000-000000000001', 'BACKUP_ARCHIVE', 'Restore access can be blocked via webhook/restore guard', 'RETAIN', FALSE),
  ('rule_15', '00000000-0000-0000-0000-000000000001', 'ACCOUNT_TOMBSTONE', 'Account is deleted and only a stable internal user_id is needed for retained refs', 'REDACT', FALSE)
ON CONFLICT (workspace_id, rule_id) DO NOTHING;
