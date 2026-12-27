ALTER TABLE erasure_jobs
  ADD COLUMN IF NOT EXISTS origin TEXT NOT NULL DEFAULT 'UI',
  ADD COLUMN IF NOT EXISTS request_idempotency_key TEXT,
  ADD COLUMN IF NOT EXISTS webhook_url TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_erasure_jobs_idempotency
  ON erasure_jobs (workspace_id, request_idempotency_key)
  WHERE request_idempotency_key IS NOT NULL;
