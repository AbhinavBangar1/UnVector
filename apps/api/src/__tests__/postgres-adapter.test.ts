import { describe, expect, it } from "vitest";
import { PostgresAdapter, type QueryablePool } from "../connectors/postgres.adapter.js";
import { asReadOnlyAdapter, type SubjectHandles } from "../connectors/types.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const mockIntegration: DecryptedIntegration = {
  id: "11111111-1111-1111-1111-111111111111",
  workspaceId: "00000000-0000-0000-0000-000000000001",
  name: "Supabase Primary",
  connectorType: "POSTGRES",
  endpoint: "primary",
  lookupKey: "email",
  defaultPolicy: "ERASE",
  credentialKeys: [],
  credentials: {},
  metadata: {},
  status: "CONNECTED",
  lastLatencyMs: 12,
  lastTestedAt: null,
  createdAt: new Date().toISOString(),
};

describe("Read/Write isolation & PostgresAdapter", () => {
  it("strips executeMutation when wrapped with asReadOnlyAdapter", () => {
    const adapter = new PostgresAdapter();
    const ro = asReadOnlyAdapter(adapter);
    expect(typeof ro.discover).toBe("function");
    expect(typeof ro.verifyAbsent).toBe("function");
    expect("executeMutation" in ro).toBe(false);
  });

  it("discovers dependency-ordered DAG nodes and verifies clean deletion", async () => {
    let usersPresent = 1;
    let ticketsPresent = 2;
    let ordersPresent = 1;

    const fakePool: QueryablePool = {
      async query<T>(sql: string) {
        if (sql.includes("FROM app_users u") || sql.includes("FROM app_users\n")) {
          const rows = usersPresent
            ? [{ user_id: "usr_00001", legal_hold: false, legal_hold_reason: null }]
            : [];
          return { rows: rows as T[], rowCount: rows.length };
        }
        if (sql.includes("COUNT(*)::text AS cnt FROM app_user_audit_log")) {
          return { rows: [{ cnt: "0" }] as T[], rowCount: 1 };
        }
        if (sql.includes("FROM app_orders WHERE user_id")) {
          return {
            rows: [{ cnt: String(ordersPresent), held: false }] as T[],
            rowCount: 1,
          };
        }
        if (sql.includes("COUNT(*)::text AS cnt FROM app_support_tickets")) {
          return { rows: [{ cnt: String(ticketsPresent) }] as T[], rowCount: 1 };
        }
        if (sql.startsWith("DELETE FROM app_support_tickets")) {
          const prev = ticketsPresent;
          ticketsPresent = 0;
          return { rows: [], rowCount: prev };
        }
        if (sql.startsWith("UPDATE app_orders")) {
          const prev = ordersPresent;
          ordersPresent = 0;
          return { rows: [], rowCount: prev };
        }
        if (sql.startsWith("UPDATE app_users")) {
          const prev = usersPresent;
          usersPresent = 0;
          return { rows: [], rowCount: prev };
        }
        if (sql.includes("FROM app_users") && sql.includes("email IS NOT NULL")) {
          return { rows: [{ cnt: String(usersPresent) }] as T[], rowCount: 1 };
        }
        return { rows: [], rowCount: 0 };
      },
    };

    const adapter = new PostgresAdapter(fakePool);
    const handles: SubjectHandles = {
      subjectHash: "v1:fd19e8fa9ee832db",
      identifierType: "EMAIL",
      primaryValue: "arthur.chevalier.1@acme-corp.test",
      aliases: [],
    };

    const discovered = await adapter.discover(mockIntegration, handles);
    expect(discovered.map((d) => d.entityName)).toEqual([
      "app_support_tickets",
      "app_orders",
      "app_users",
    ]);
    const parentNode = discovered.find((d) => d.entityName === "app_users");
    expect(parentNode?.dependsOnEntities).toEqual([
      "app_support_tickets",
      "app_orders",
    ]);

    const tktMut = await adapter.executeMutation(
      mockIntegration,
      "app_support_tickets",
      "ERASE",
      handles,
      { jobId: "j1", nodeId: "n1", idempotencyKey: "j1:n1" }
    );
    expect(tktMut.mutatedCount).toBe(2);

    const ordMut = await adapter.executeMutation(
      mockIntegration,
      "app_orders",
      "ANONYMIZE_RETAIN",
      handles,
      { jobId: "j1", nodeId: "n2", idempotencyKey: "j1:n2" }
    );
    expect(ordMut.actionApplied).toBe("ANONYMIZE_RETAIN");

    const usrMut = await adapter.executeMutation(
      mockIntegration,
      "app_users",
      "ANONYMIZE_RETAIN",
      handles,
      { jobId: "j1", nodeId: "n3", idempotencyKey: "j1:n3" }
    );
    expect(usrMut.actionApplied).toBe("TOMBSTONED");

    const ver = await adapter.verifyAbsent(mockIntegration, "app_users", handles);
    expect(ver.verifiedEmpty).toBe(true);
    expect(ver.residualCount).toBe(0);
  });
});
