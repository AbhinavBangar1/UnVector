-- Migration 003: Policy Rule active toggles + legal basis metadata, and Signing Key registry

ALTER TABLE policy_rules
  ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE,
  ADD COLUMN IF NOT EXISTS legal_basis TEXT NOT NULL DEFAULT 'GDPR Art. 17(1)';

UPDATE policy_rules SET legal_basis = 'GDPR Art. 17(1)'
  WHERE rule_id IN ('rule_01', 'rule_02', 'rule_03', 'rule_04', 'rule_05', 'rule_06', 'rule_09', 'rule_10', 'rule_11', 'rule_15');

UPDATE policy_rules SET legal_basis = 'CCPA Sec. 1798.105 / GDPR Art. 17(1)'
  WHERE rule_id IN ('rule_07', 'rule_08');

UPDATE policy_rules SET legal_basis = 'GDPR Art. 17(3)(b) Statutory Tax'
  WHERE rule_id = 'rule_12';

UPDATE policy_rules SET legal_basis = 'GDPR Art. 17(3)(e) Legal Claim'
  WHERE rule_id = 'rule_13';

UPDATE policy_rules SET legal_basis = 'GDPR Art. 17(2) Anti-Reingestion'
  WHERE rule_id = 'rule_14';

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
