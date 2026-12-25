import { DsarRequestSchema, type AgentTrace, type DsarRequest } from "@unvector/shared";
import type { SubjectHandles } from "../connectors/types.js";
import { buildTraceEntry, GENESIS_HASH } from "../crypto/hash-chain.js";
import { deriveSubjectHash, sha256Hex } from "../crypto/subject-hasher.js";
import { getPool } from "../db/pool.js";

export interface AliasLookupResult {
  resolvedUserId?: string;
  aliases: string[];
}

export type AliasLookupFn = (
  primaryValue: string,
  identifierType: DsarRequest["identifierType"]
) => Promise<AliasLookupResult>;

/**
 * Default read-only historical alias lookup against app_users + app_user_audit_log.
 * Keeps resolved emails/phones strictly in ephemeral RAM.
 */
export const lookupPostgresAliases: AliasLookupFn = async (
  primaryValue,
  identifierType
) => {
  try {
    const pool = getPool();
    const trimmed = primaryValue.trim();

    let userId: string | undefined;
    if (identifierType === "EMAIL") {
      const lowered = trimmed.toLowerCase();
      const res = await pool.query<{ user_id: string }>(
        `SELECT u.user_id FROM app_users u
         LEFT JOIN app_user_audit_log a ON a.user_id = u.user_id
         WHERE LOWER(u.email) = $1 OR (a.field_name = 'email' AND LOWER(a.old_value) = $1)
         LIMIT 1`,
        [lowered]
      );
      userId = res.rows[0]?.user_id;
    } else if (identifierType === "PHONE") {
      const res = await pool.query<{ user_id: string }>(
        `SELECT u.user_id FROM app_users u
         LEFT JOIN app_user_audit_log a ON a.user_id = u.user_id
         WHERE u.phone = $1 OR (a.field_name = 'phone' AND a.old_value = $1)
         LIMIT 1`,
        [trimmed]
      );
      userId = res.rows[0]?.user_id;
    } else {
      const res = await pool.query<{ user_id: string }>(
        `SELECT user_id FROM app_users WHERE user_id = $1 LIMIT 1`,
        [trimmed]
      );
      userId = res.rows[0]?.user_id ?? trimmed;
    }

    if (!userId) return { aliases: [] };

    const [userRow, auditRows] = await Promise.all([
      pool.query<{ email: string | null; phone: string | null }>(
        `SELECT email, phone FROM app_users WHERE user_id = $1`,
        [userId]
      ),
      pool.query<{ old_value: string | null; new_value: string | null }>(
        `SELECT old_value, new_value FROM app_user_audit_log WHERE user_id = $1`,
        [userId]
      ),
    ]);

    const aliasSet = new Set<string>();
    if (userRow.rows[0]?.email) aliasSet.add(userRow.rows[0].email);
    if (userRow.rows[0]?.phone) aliasSet.add(userRow.rows[0].phone);
    for (const row of auditRows.rows) {
      if (row.old_value) aliasSet.add(row.old_value);
      if (row.new_value) aliasSet.add(row.new_value);
    }
    aliasSet.delete(trimmed);

    return {
      resolvedUserId: userId,
      aliases: Array.from(aliasSet),
    };
  } catch {
    return { aliases: [] };
  }
};

export interface IngestionOutput {
  subjectHash: string;
  identifierType: DsarRequest["identifierType"];
  pepperVersion: string;
  handles: SubjectHandles;
  aliasCount: number;
  trace: AgentTrace;
}

/**
 * Agent 1: Ingestion & Historical Alias Resolver.
 * Validates DSAR input, computes HMAC-SHA256 subject_hash, resolves historical aliases
 * in ephemeral RAM, and emits a zero-PII genesis trace link.
 */
export async function runIngestionAgent(params: {
  jobId: string;
  rawRequest: unknown;
  aliasLookup?: AliasLookupFn;
}): Promise<IngestionOutput> {
  const start = Date.now();
  const parsed = DsarRequestSchema.parse(params.rawRequest);
  const { subjectHash, identifierType, pepperVersion } = deriveSubjectHash(
    parsed.subjectIdentifier,
    parsed.identifierType
  );

  const lookup = params.aliasLookup ?? lookupPostgresAliases;
  const resolved = await lookup(parsed.subjectIdentifier.trim(), identifierType);

  const handles: SubjectHandles = {
    subjectHash,
    identifierType,
    primaryValue: parsed.subjectIdentifier.trim(),
    aliases: resolved.aliases,
    resolvedUserId: resolved.resolvedUserId,
  };

  const trace = buildTraceEntry({
    prevTraceHash: GENESIS_HASH,
    jobId: params.jobId,
    nodeId: null,
    agentRole: "INGESTION_RESOLVER",
    toolScope: "INGEST",
    attemptId: `${params.jobId}:ingest:1`,
    summary: `Derived ${pepperVersion} HMAC subject_hash (${identifierType}); resolved ${resolved.aliases.length} historical alias(es) in RAM with 0B PII logged`,
    inputHash: sha256Hex({
      identifierType,
      jurisdiction: parsed.jurisdiction,
      chaosProfile: parsed.chaosProfile,
    }),
    outputHash: sha256Hex({
      subjectHash,
      aliasCount: resolved.aliases.length,
      hasResolvedUserId: Boolean(resolved.resolvedUserId),
    }),
    latencyMs: Date.now() - start,
  });

  return {
    subjectHash,
    identifierType,
    pepperVersion,
    handles,
    aliasCount: resolved.aliases.length,
    trace,
  };
}
