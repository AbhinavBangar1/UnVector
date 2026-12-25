import { describe, expect, it } from "vitest";
import { runDiscoveryAgent } from "../agents/discovery.agent.js";
import { runPolicyGatekeeperAgent } from "../agents/policy.agent.js";
import type { ReadOnlyAdapter, SubjectHandles } from "../connectors/types.js";
import { GENESIS_HASH, verifyTraceChain } from "../crypto/hash-chain.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const makeInt = (
  id: string,
  connectorType: DecryptedIntegration["connectorType"]
): DecryptedIntegration => ({
  id,
  workspaceId: "00000000-0000-0000-0000-000000000001",
  name: `${connectorType} Int`,
  connectorType,
  endpoint: "https://mock.local",
  lookupKey: "email",
  defaultPolicy: "ERASE",
  credentialKeys: [],
  credentials: {},
  metadata: {},
  status: "CONNECTED",
  lastLatencyMs: 10,
  lastTestedAt: null,
  createdAt: new Date().toISOString(),
});

describe("Discovery Planner & Policy Gatekeeper agents", () => {
  it("discovers entities in dependency order and gates legal holds for HITL approval", async () => {
    const handles: SubjectHandles = {
      subjectHash: "v1:fa851787",
      identifierType: "EMAIL",
      primaryValue: "thabo.chevalier.5@fastmail.test",
      aliases: [],
    };

    const integrations = [
      makeInt("int-vec", "UPSTASH_VECTOR"),
      makeInt("int-pg", "POSTGRES"),
      makeInt("int-stripe", "STRIPE"),
    ];

    const fakeAdapters: Record<string, ReadOnlyAdapter> = {
      POSTGRES: {
        connectorType: "POSTGRES",
        async discover(_int, h) {
          h.resolvedUserId = "usr_00005";
          return [
            {
              entityName: "app_orders",
              dataCategory: "SECURITY_AUDIT_LOG",
              recordCount: 2,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: true,
            },
            {
              entityName: "app_users",
              dataCategory: "ACCOUNT_TOMBSTONE",
              recordCount: 1,
              dependsOnEntities: ["app_orders"],
              legalHoldDetected: false,
              statutoryRetentionDetected: true,
            },
          ];
        },
        async verifyAbsent() {
          return { verifiedEmpty: true, residualCount: 0, diagnosticSummary: "ok" };
        },
      },
      UPSTASH_VECTOR: {
        connectorType: "UPSTASH_VECTOR",
        async discover(_int, h) {
          // Verify Postgres ran first and populated resolvedUserId
          expect(h.resolvedUserId).toBe("usr_00005");
          return [
            {
              entityName: "rag_chunks",
              dataCategory: "SEARCH_INDEX_ENTRY",
              recordCount: 4,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
          ];
        },
        async verifyAbsent() {
          return { verifiedEmpty: true, residualCount: 0, diagnosticSummary: "ok" };
        },
      },
      STRIPE: {
        connectorType: "STRIPE",
        async discover() {
          return [
            {
              entityName: "stripe_disputes",
              dataCategory: "LEGAL_HOLD_RECORD",
              recordCount: 1,
              dependsOnEntities: [],
              legalHoldDetected: true,
              legalHoldReason: "Active Stripe dispute dp_5",
              statutoryRetentionDetected: true,
            },
          ];
        },
        async verifyAbsent() {
          return { verifiedEmpty: true, residualCount: 0, diagnosticSummary: "ok" };
        },
      },
    };

    const discovery = await runDiscoveryAgent({
      jobId: "job_dag_01",
      integrations,
      handles,
      prevTraceHash: GENESIS_HASH,
      getAdapter: (type) => fakeAdapters[type],
    });

    expect(discovery.nodes).toHaveLength(4);
    expect(discovery.totalRecords).toBe(8);

    const ordersNode = discovery.nodes.find((n) => n.entityName === "app_orders");
    const usersNode = discovery.nodes.find((n) => n.entityName === "app_users");
    expect(usersNode?.dependsOn).toEqual([ordersNode?.id]);

    const policy = await runPolicyGatekeeperAgent({
      jobId: "job_dag_01",
      items: discovery.items,
      nodes: discovery.nodes,
      prevTraceHash: discovery.trace.traceHash,
    });

    expect(policy.requiresHitlApproval).toBe(true);
    expect(policy.summary).toEqual({
      erase: 1, // rag_chunks
      anonymizeRetain: 2, // app_orders, app_users
      holdBlocked: 1, // stripe_disputes
    });

    const disputeNode = policy.nodes.find((n) => n.entityName === "stripe_disputes");
    expect(disputeNode?.status).toBe("AWAITING_APPROVAL");

    const chain = verifyTraceChain([discovery.trace, policy.trace]);
    expect(chain.valid).toBe(true);
  });
});
