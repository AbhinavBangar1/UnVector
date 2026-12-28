import type {
  ConnectorType,
  IntegrationInput,
  PolicyAction,
} from "@unvector/shared";
import { decryptCredentials, encryptCredentials } from "../crypto/credential-cipher.js";
import { getPool } from "../db/pool.js";
import { probeConnector, type ProbeResult } from "./probe.js";

export const DEFAULT_WORKSPACE_ID = "00000000-0000-0000-0000-000000000001";

export interface IntegrationRow {
  id: string;
  workspace_id: string;
  name: string;
  connector_type: ConnectorType;
  endpoint: string | null;
  lookup_key: string;
  default_policy: PolicyAction;
  encrypted_credentials: string;
  metadata_json: Record<string, unknown>;
  status: "CONNECTED" | "ERROR" | "DISABLED";
  last_latency_ms: number | null;
  last_tested_at: string | null;
  created_at: string;
}

export interface PublicIntegration {
  id: string;
  workspaceId: string;
  name: string;
  connectorType: ConnectorType;
  endpoint: string | null;
  lookupKey: string;
  defaultPolicy: PolicyAction;
  credentialKeys: string[];
  metadata: Record<string, unknown>;
  status: "CONNECTED" | "ERROR" | "DISABLED";
  lastLatencyMs: number | null;
  lastTestedAt: string | null;
  createdAt: string;
}

export interface DecryptedIntegration extends PublicIntegration {
  credentials: Record<string, string>;
}

/**
 * Strips encrypted/raw secrets before returning integration records over HTTP.
 */
export function sanitizeIntegrationRow(row: IntegrationRow): PublicIntegration {
  let credentialKeys: string[] = [];
  try {
    credentialKeys = Object.keys(decryptCredentials(row.encrypted_credentials));
  } catch {
    credentialKeys = [];
  }

  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    connectorType: row.connector_type,
    endpoint: row.endpoint,
    lookupKey: row.lookup_key,
    defaultPolicy: row.default_policy,
    credentialKeys,
    metadata: row.metadata_json ?? {},
    status: row.status,
    lastLatencyMs: row.last_latency_ms,
    lastTestedAt: row.last_tested_at,
    createdAt: row.created_at,
  };
}

export async function listIntegrations(
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PublicIntegration[]> {
  const { rows } = await getPool().query<IntegrationRow>(
    `SELECT * FROM integrations WHERE workspace_id = $1 ORDER BY created_at ASC`,
    [workspaceId]
  );
  return rows.map(sanitizeIntegrationRow);
}

export async function listActiveIntegrationsWithCredentials(
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<DecryptedIntegration[]> {
  const { rows } = await getPool().query<IntegrationRow>(
    `SELECT * FROM integrations WHERE workspace_id = $1 AND status != 'DISABLED' ORDER BY created_at ASC`,
    [workspaceId]
  );
  return rows.map((row) => ({
    ...sanitizeIntegrationRow(row),
    credentials: decryptCredentials(row.encrypted_credentials),
  }));
}

export async function getIntegrationWithCredentials(
  id: string
): Promise<DecryptedIntegration | null> {
  const { rows } = await getPool().query<IntegrationRow>(
    `SELECT * FROM integrations WHERE id = $1`,
    [id]
  );
  if (rows.length === 0) return null;
  const row = rows[0];
  return {
    ...sanitizeIntegrationRow(row),
    credentials: decryptCredentials(row.encrypted_credentials),
  };
}

export async function createIntegration(
  input: IntegrationInput,
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PublicIntegration> {
  const encrypted = encryptCredentials(input.credentials);
  const { rows } = await getPool().query<IntegrationRow>(
    `INSERT INTO integrations (
      workspace_id, name, connector_type, endpoint, lookup_key,
      default_policy, encrypted_credentials, metadata_json, status
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, 'CONNECTED')
    RETURNING *`,
    [
      workspaceId,
      input.name,
      input.connectorType,
      input.endpoint ?? null,
      input.lookupKey,
      input.defaultPolicy,
      encrypted,
      JSON.stringify(input.metadata ?? {}),
    ]
  );
  return sanitizeIntegrationRow(rows[0]);
}

export async function updateIntegration(
  id: string,
  patch: Partial<IntegrationInput> & { status?: "CONNECTED" | "ERROR" | "DISABLED" }
): Promise<PublicIntegration | null> {
  const existingRes = await getPool().query<IntegrationRow>(
    `SELECT * FROM integrations WHERE id = $1`,
    [id]
  );
  if (existingRes.rows.length === 0) return null;
  const existing = existingRes.rows[0];

  const encrypted = patch.credentials
    ? encryptCredentials(patch.credentials)
    : existing.encrypted_credentials;

  const { rows } = await getPool().query<IntegrationRow>(
    `UPDATE integrations SET
      name = $2,
      connector_type = $3,
      endpoint = $4,
      lookup_key = $5,
      default_policy = $6,
      encrypted_credentials = $7,
      metadata_json = $8::jsonb,
      status = $9
    WHERE id = $1
    RETURNING *`,
    [
      id,
      patch.name ?? existing.name,
      patch.connectorType ?? existing.connector_type,
      patch.endpoint !== undefined ? patch.endpoint : existing.endpoint,
      patch.lookupKey ?? existing.lookup_key,
      patch.defaultPolicy ?? existing.default_policy,
      encrypted,
      JSON.stringify(patch.metadata ?? existing.metadata_json ?? {}),
      patch.status ?? existing.status,
    ]
  );
  return sanitizeIntegrationRow(rows[0]);
}

export async function deleteIntegration(id: string): Promise<boolean> {
  const res = await getPool().query(`DELETE FROM integrations WHERE id = $1`, [id]);
  return (res.rowCount ?? 0) > 0;
}

export async function testAndRecordIntegration(
  id: string
): Promise<{ integration: PublicIntegration; probe: ProbeResult } | null> {
  const integration = await getIntegrationWithCredentials(id);
  if (!integration) return null;

  const probe = await probeConnector({
    connectorType: integration.connectorType,
    endpoint: integration.endpoint,
    credentials: integration.credentials,
    metadata: integration.metadata,
  });

  const nextStatus = probe.ok ? "CONNECTED" : "ERROR";
  const { rows } = await getPool().query<IntegrationRow>(
    `UPDATE integrations
     SET status = $2, last_latency_ms = $3, last_tested_at = NOW()
     WHERE id = $1
     RETURNING *`,
    [id, nextStatus, probe.latencyMs]
  );

  return {
    integration: sanitizeIntegrationRow(rows[0]),
    probe,
  };
}
