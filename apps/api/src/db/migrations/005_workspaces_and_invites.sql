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

CREATE INDEX IF NOT EXISTS idx_workspace_members_user_id
  ON workspace_members (user_id);

CREATE INDEX IF NOT EXISTS idx_workspace_members_email
  ON workspace_members (LOWER(email));

CREATE TABLE IF NOT EXISTS workspace_invites (
  id UUID PRIMARY KEY,
  workspace_id UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'DPO',
  token TEXT NOT NULL UNIQUE,
  invited_by_email TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  accepted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_workspace_invites_token
  ON workspace_invites (token);

INSERT INTO workspaces (id, name, slug, allowed_domain)
VALUES ('00000000-0000-4000-8000-000000000001'::uuid, 'Acme Corp.', 'acme-corp', NULL)
ON CONFLICT DO NOTHING;
