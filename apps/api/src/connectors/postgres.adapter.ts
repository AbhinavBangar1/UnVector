import type { PolicyAction } from "@unvector/shared";
import { Pool } from "pg";
import { getPool } from "../db/pool.js";
import type { DecryptedIntegration } from "../integrations/registry.js";
import type {
  ConnectorAdapter,
  DiscoveredEntity,
  MutationContext,
  MutationResult,
  SubjectHandles,
  VerificationResult,
} from "./types.js";

export interface QueryablePool {
  query<T = Record<string, unknown>>(
    sql: string,
    params?: unknown[]
  ): Promise<{ rows: T[]; rowCount: number | null }>;
}

async function withTargetPool<T>(
  integration: DecryptedIntegration,
  fn: (pool: QueryablePool) => Promise<T>
): Promise<T> {
  const connStr =
    integration.credentials.connectionString ??
    integration.credentials.apiKey ??
    integration.endpoint ??
    "";
  if (!connStr || connStr === "primary") {
    return fn(getPool());
  }

  const externalPool = new Pool({
    connectionString: connStr,
    max: 3,
    connectionTimeoutMillis: 5000,
    ssl: connStr.includes("supabase") ? { rejectUnauthorized: false } : undefined,
  });
  try {
    return await fn(externalPool);
  } finally {
    await externalPool.end();
  }
}

async function resolveTargetUserIds(
  pool: QueryablePool,
  handles: SubjectHandles
): Promise<{
  userIds: string[];
  legalHold: boolean;
  legalHoldReason?: string;
}> {
  const candidates = Array.from(
    new Set([handles.primaryValue, ...handles.aliases].filter(Boolean))
  );
  if (handles.resolvedUserId) {
    return { userIds: [handles.resolvedUserId], legalHold: false };
  }

  let sql = "";
  let params: unknown[] = [];

  if (handles.identifierType === "EMAIL") {
    const lowered = candidates.map((c) => c.toLowerCase());
    sql = `
      SELECT DISTINCT u.user_id, u.legal_hold, u.legal_hold_reason
      FROM app_users u
      LEFT JOIN app_user_audit_log a ON a.user_id = u.user_id
      WHERE LOWER(u.email) = ANY($1)
         OR (a.field_name = 'email' AND LOWER(a.old_value) = ANY($1))
    `;
    params = [lowered];
  } else if (handles.identifierType === "PHONE") {
    sql = `
      SELECT DISTINCT u.user_id, u.legal_hold, u.legal_hold_reason
      FROM app_users u
      LEFT JOIN app_user_audit_log a ON a.user_id = u.user_id
      WHERE u.phone = ANY($1)
         OR (a.field_name = 'phone' AND a.old_value = ANY($1))
    `;
    params = [candidates];
  } else {
    sql = `
      SELECT user_id, legal_hold, legal_hold_reason
      FROM app_users
      WHERE user_id = ANY($1)
    `;
    params = [candidates];
  }

  const { rows } = await pool.query<{
    user_id: string;
    legal_hold: boolean;
    legal_hold_reason: string | null;
  }>(sql, params);

  const userIds = rows.map((r) => r.user_id);
  const heldRow = rows.find((r) => r.legal_hold);
  return {
    userIds,
    legalHold: Boolean(heldRow),
    legalHoldReason: heldRow?.legal_hold_reason ?? undefined,
  };
}

export class PostgresAdapter implements ConnectorAdapter {
  public readonly connectorType = "POSTGRES" as const;

  constructor(private readonly injectedPool?: QueryablePool) {}

  private async runWithPool<T>(
    integration: DecryptedIntegration,
    fn: (pool: QueryablePool) => Promise<T>
  ): Promise<T> {
    if (this.injectedPool) return fn(this.injectedPool);
    return withTargetPool(integration, fn);
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    return this.runWithPool(integration, async (pool) => {
      const { userIds, legalHold, legalHoldReason } =
        await resolveTargetUserIds(pool, handles);
      if (userIds.length === 0) return [];

      handles.resolvedUserId = userIds[0];

      const [auditRes, ordersRes, ticketsRes] = await Promise.all([
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM app_user_audit_log WHERE user_id = ANY($1)`,
          [userIds]
        ),
        pool.query<{ cnt: string; held: boolean }>(
          `SELECT COUNT(*)::text AS cnt, BOOL_OR(dispute_hold) AS held
           FROM app_orders WHERE user_id = ANY($1) AND anonymized_at IS NULL`,
          [userIds]
        ),
        pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM app_support_tickets WHERE user_id = ANY($1) AND redacted_at IS NULL`,
          [userIds]
        ),
      ]);

      const discovered: DiscoveredEntity[] = [];
      const ticketCount = Number(ticketsRes.rows[0]?.cnt ?? 0);
      const orderCount = Number(ordersRes.rows[0]?.cnt ?? 0);
      const orderHold = Boolean(ordersRes.rows[0]?.held);
      const auditCount = Number(auditRes.rows[0]?.cnt ?? 0);

      if (ticketCount > 0) {
        discovered.push({
          entityName: "app_support_tickets",
          dataCategory: "SUPPORT_MESSAGE",
          recordCount: ticketCount,
          dependsOnEntities: [],
          legalHoldDetected: false,
          statutoryRetentionDetected: false,
        });
      }

      if (orderCount > 0) {
        discovered.push({
          entityName: "app_orders",
          dataCategory: orderHold ? "LEGAL_HOLD_RECORD" : "SECURITY_AUDIT_LOG",
          recordCount: orderCount,
          dependsOnEntities: [],
          legalHoldDetected: orderHold,
          legalHoldReason: orderHold ? "Active order dispute hold" : undefined,
          statutoryRetentionDetected: true,
        });
      }

      if (auditCount > 0) {
        discovered.push({
          entityName: "app_user_audit_log",
          dataCategory: "SECONDARY_IDENTIFIER",
          recordCount: auditCount,
          dependsOnEntities: [],
          legalHoldDetected: false,
          statutoryRetentionDetected: false,
        });
      }

      const parentDeps = discovered.map((d) => d.entityName);
      discovered.push({
        entityName: "app_users",
        dataCategory: orderCount > 0 ? "ACCOUNT_TOMBSTONE" : "USER_PROFILE",
        recordCount: userIds.length,
        dependsOnEntities: parentDeps,
        legalHoldDetected: legalHold,
        legalHoldReason,
        statutoryRetentionDetected: orderCount > 0,
      });

      return discovered;
    });
  }

  async executeMutation(
    integration: DecryptedIntegration,
    entityName: string,
    action: PolicyAction,
    handles: SubjectHandles,
    _context: MutationContext
  ): Promise<MutationResult> {
    if (action === "HOLD_BLOCKED") {
      return {
        mutatedCount: 0,
        actionApplied: "HOLD_BLOCKED",
        summary: `${entityName} held under legal/dispute hold policy`,
      };
    }

    return this.runWithPool(integration, async (pool) => {
      const { userIds } = await resolveTargetUserIds(pool, handles);
      if (userIds.length === 0) {
        return {
          mutatedCount: 0,
          actionApplied: action,
          summary: `No matching rows found in ${entityName}`,
        };
      }

      const anonId = `ANON_${handles.subjectHash.slice(3, 15)}`;

      switch (entityName) {
        case "app_support_tickets": {
          if (action === "ANONYMIZE_RETAIN") {
            const res = await pool.query(
              `UPDATE app_support_tickets
               SET body_text = '[REDACTED]', attachment_name = NULL, redacted_at = NOW()
               WHERE user_id = ANY($1) AND redacted_at IS NULL`,
              [userIds]
            );
            return {
              mutatedCount: res.rowCount ?? 0,
              actionApplied: "REDACTED",
              summary: `Redacted PII in ${res.rowCount ?? 0} support tickets`,
            };
          }
          const res = await pool.query(
            `DELETE FROM app_support_tickets WHERE user_id = ANY($1)`,
            [userIds]
          );
          return {
            mutatedCount: res.rowCount ?? 0,
            actionApplied: "ERASE",
            summary: `Deleted ${res.rowCount ?? 0} support tickets`,
          };
        }

        case "app_orders": {
          const res = await pool.query(
            `UPDATE app_orders
             SET user_id = $2, anonymized_at = NOW()
             WHERE user_id = ANY($1) AND dispute_hold = FALSE AND anonymized_at IS NULL`,
            [userIds, anonId]
          );
          return {
            mutatedCount: res.rowCount ?? 0,
            actionApplied: "ANONYMIZE_RETAIN",
            summary: `Anonymized ${res.rowCount ?? 0} statutory orders to ${anonId}`,
          };
        }

        case "app_user_audit_log": {
          const res = await pool.query(
            `DELETE FROM app_user_audit_log WHERE user_id = ANY($1)`,
            [userIds]
          );
          return {
            mutatedCount: res.rowCount ?? 0,
            actionApplied: "ERASE",
            summary: `Purged ${res.rowCount ?? 0} historical alias audit records`,
          };
        }

        case "app_users": {
          if (action === "ANONYMIZE_RETAIN") {
            const res = await pool.query(
              `UPDATE app_users
               SET name = NULL, email = NULL, phone = NULL, email_hash = NULL, tombstoned_at = NOW(), updated_at = NOW()
               WHERE user_id = ANY($1) AND legal_hold = FALSE`,
              [userIds]
            );
            return {
              mutatedCount: res.rowCount ?? 0,
              actionApplied: "TOMBSTONED",
              summary: `Tombstoned ${res.rowCount ?? 0} user rows while preserving non-PII FK`,
            };
          }
          const res = await pool.query(
            `DELETE FROM app_users WHERE user_id = ANY($1) AND legal_hold = FALSE`,
            [userIds]
          );
          return {
            mutatedCount: res.rowCount ?? 0,
            actionApplied: "ERASE",
            summary: `Deleted ${res.rowCount ?? 0} user profile rows`,
          };
        }

        default:
          return {
            mutatedCount: 0,
            actionApplied: action,
            summary: `No mutation handler defined for ${entityName}`,
          };
      }
    });
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles
  ): Promise<VerificationResult> {
    return this.runWithPool(integration, async (pool) => {
      const { userIds } = await resolveTargetUserIds(pool, handles);
      if (userIds.length === 0) {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: `${entityName}: 0 matching PII records remain`,
        };
      }

      let residual = 0;
      if (entityName === "app_users") {
        const res = await pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM app_users
           WHERE user_id = ANY($1) AND legal_hold = FALSE
             AND (email IS NOT NULL OR name IS NOT NULL OR phone IS NOT NULL)`,
          [userIds]
        );
        residual = Number(res.rows[0]?.cnt ?? 0);
      } else if (entityName === "app_support_tickets") {
        const res = await pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM app_support_tickets
           WHERE user_id = ANY($1) AND redacted_at IS NULL`,
          [userIds]
        );
        residual = Number(res.rows[0]?.cnt ?? 0);
      } else if (entityName === "app_orders") {
        const res = await pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM app_orders
           WHERE user_id = ANY($1) AND dispute_hold = FALSE AND anonymized_at IS NULL`,
          [userIds]
        );
        residual = Number(res.rows[0]?.cnt ?? 0);
      } else if (entityName === "app_user_audit_log") {
        const res = await pool.query<{ cnt: string }>(
          `SELECT COUNT(*)::text AS cnt FROM app_user_audit_log WHERE user_id = ANY($1)`,
          [userIds]
        );
        residual = Number(res.rows[0]?.cnt ?? 0);
      }

      return {
        verifiedEmpty: residual === 0,
        residualCount: residual,
        failureCode: residual > 0 ? "POSTGRES_RESIDUAL_ROWS" : undefined,
        diagnosticSummary:
          residual === 0
            ? `${entityName}: verified 0 unredacted PII records`
            : `${entityName}: ${residual} residual PII rows still present`,
      };
    });
  }
}
