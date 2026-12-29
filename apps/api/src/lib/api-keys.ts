import crypto from "node:crypto";
import { env } from "../config/env.js";
import {
  decryptCredentials,
  encryptCredentials,
} from "../crypto/credential-cipher.js";
import { getPool } from "../db/pool.js";

export interface StoredApiKey {
  id: string;
  workspaceId: string;
  name: string;
  maskedKey: string;
  requestCount: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface PublicDeveloperApiKey {
  id: string;
  name: string;
  maskedKey: string;
  requests30d: string;
  lastUsed: string;
  createdAt: string;
}

interface MemoryKeyRecord extends StoredApiKey {
  keyHash: string;
  rawKey: string;
  revokedAt: string | null;
}

const memoryKeys = new Map<string, MemoryKeyRecord>();
let tableEnsured = false;

function hashRawKey(rawKey: string): string {
  return crypto.createHash("sha256").update(rawKey, "utf8").digest("hex");
}

function formatRelativeTime(iso: string | null): string {
  if (!iso) return "Never";
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return diffSec <= 5 ? "Just now" : `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function toPublicApiKey(record: StoredApiKey): PublicDeveloperApiKey {
  return {
    id: record.id,
    name: record.name,
    maskedKey: record.maskedKey,
    requests30d: record.requestCount.toLocaleString("en-US"),
    lastUsed: formatRelativeTime(record.lastUsedAt),
    createdAt: record.createdAt,
  };
}

function usePostgresKeys(): boolean {
  return Boolean(env.DATABASE_URL && env.NODE_ENV !== "test");
}

async function ensureApiKeysTable(): Promise<void> {
  if (tableEnsured || !usePostgresKeys()) return;
  await getPool().query(`
    CREATE TABLE IF NOT EXISTS developer_api_keys (
      id TEXT PRIMARY KEY,
      workspace_id UUID NOT NULL,
      name TEXT NOT NULL,
      masked_key TEXT NOT NULL,
      key_hash TEXT NOT NULL UNIQUE,
      encrypted_key TEXT,
      request_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TIMESTAMPTZ,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    ALTER TABLE developer_api_keys ADD COLUMN IF NOT EXISTS encrypted_key TEXT;
    CREATE INDEX IF NOT EXISTS idx_developer_api_keys_ws
      ON developer_api_keys (workspace_id, created_at DESC)
      WHERE revoked_at IS NULL;
  `);
  tableEnsured = true;
}

export async function listDeveloperApiKeys(
  workspaceId: string
): Promise<PublicDeveloperApiKey[]> {
  if (!usePostgresKeys()) {
    return Array.from(memoryKeys.values())
      .filter((k) => k.workspaceId === workspaceId && !k.revokedAt)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(toPublicApiKey);
  }

  await ensureApiKeysTable();
  const { rows } = await getPool().query<{
    id: string;
    workspace_id: string;
    name: string;
    masked_key: string;
    request_count: number;
    last_used_at: Date | string | null;
    created_at: Date | string;
  }>(
    `SELECT id, workspace_id, name, masked_key, request_count, last_used_at, created_at
     FROM developer_api_keys
     WHERE workspace_id = $1 AND revoked_at IS NULL
     ORDER BY created_at DESC`,
    [workspaceId]
  );

  return rows.map((r) =>
    toPublicApiKey({
      id: r.id,
      workspaceId: r.workspace_id,
      name: r.name,
      maskedKey: r.masked_key,
      requestCount: Number(r.request_count ?? 0),
      lastUsedAt: r.last_used_at ? new Date(r.last_used_at).toISOString() : null,
      createdAt: new Date(r.created_at).toISOString(),
    })
  );
}

export async function createDeveloperApiKey(
  workspaceId: string,
  name: string
): Promise<{ apiKey: PublicDeveloperApiKey; rawKey: string }> {
  const id = `key-${crypto.randomUUID().slice(0, 8)}`;
  const rawKey = `uv_live_${crypto.randomBytes(18).toString("hex")}`;
  const maskedKey = `uv_live_••••${rawKey.slice(-4)}`;
  const keyHash = hashRawKey(rawKey);
  const nowIso = new Date().toISOString();

  if (!usePostgresKeys()) {
    const rec: MemoryKeyRecord = {
      id,
      workspaceId,
      name,
      maskedKey,
      keyHash,
      rawKey,
      requestCount: 0,
      lastUsedAt: null,
      revokedAt: null,
      createdAt: nowIso,
    };
    memoryKeys.set(id, rec);
    return { apiKey: toPublicApiKey(rec), rawKey };
  }

  await ensureApiKeysTable();
  const encryptedKey = encryptCredentials({ rawKey });
  await getPool().query(
    `INSERT INTO developer_api_keys (id, workspace_id, name, masked_key, key_hash, encrypted_key, request_count, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, 0, $7)`,
    [id, workspaceId, name, maskedKey, keyHash, encryptedKey, nowIso]
  );

  return {
    apiKey: toPublicApiKey({
      id,
      workspaceId,
      name,
      maskedKey,
      requestCount: 0,
      lastUsedAt: null,
      createdAt: nowIso,
    }),
    rawKey,
  };
}

export async function revokeDeveloperApiKey(
  workspaceId: string,
  id: string
): Promise<boolean> {
  if (!usePostgresKeys()) {
    const rec = memoryKeys.get(id);
    if (!rec || rec.workspaceId !== workspaceId || rec.revokedAt) return false;
    rec.revokedAt = new Date().toISOString();
    return true;
  }

  await ensureApiKeysTable();
  const { rowCount } = await getPool().query(
    `UPDATE developer_api_keys
     SET revoked_at = NOW()
     WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL`,
    [id, workspaceId]
  );
  return (rowCount ?? 0) > 0;
}

export async function revealDeveloperApiKey(
  workspaceId: string,
  id: string
): Promise<string | null> {
  if (!usePostgresKeys()) {
    const rec = memoryKeys.get(id);
    if (!rec || rec.workspaceId !== workspaceId || rec.revokedAt) return null;
    return rec.rawKey;
  }

  await ensureApiKeysTable();
  const { rows } = await getPool().query<{ encrypted_key: string | null }>(
    `SELECT encrypted_key
     FROM developer_api_keys
     WHERE id = $1 AND workspace_id = $2 AND revoked_at IS NULL`,
    [id, workspaceId]
  );
  if (rows.length === 0 || !rows[0].encrypted_key) return null;
  const creds = decryptCredentials(rows[0].encrypted_key);
  return creds.rawKey ?? null;
}

export async function verifyAndTrackBearerKey(
  suppliedKey: string
): Promise<{ valid: true; workspaceId?: string } | null> {
  if (!suppliedKey) return null;

  // Backwards-compatible master env API key (for CLI / MCP / automated harnesses)
  const expectedBuf = Buffer.from(env.UNVECTOR_API_KEY, "utf8");
  const suppliedBuf = Buffer.from(suppliedKey, "utf8");
  if (
    suppliedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(suppliedBuf, expectedBuf)
  ) {
    return { valid: true };
  }

  const keyHash = hashRawKey(suppliedKey);

  if (!usePostgresKeys()) {
    for (const rec of memoryKeys.values()) {
      if (rec.keyHash === keyHash && !rec.revokedAt) {
        rec.requestCount += 1;
        rec.lastUsedAt = new Date().toISOString();
        return { valid: true, workspaceId: rec.workspaceId };
      }
    }
    return null;
  }

  await ensureApiKeysTable();
  const { rows } = await getPool().query<{ workspace_id: string }>(
    `UPDATE developer_api_keys
     SET request_count = request_count + 1, last_used_at = NOW()
     WHERE key_hash = $1 AND revoked_at IS NULL
     RETURNING workspace_id`,
    [keyHash]
  );

  if (rows.length === 0) return null;
  return { valid: true, workspaceId: rows[0].workspace_id };
}
