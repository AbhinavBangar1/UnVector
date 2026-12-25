import { describe, expect, it } from "vitest";
import {
  asReadOnlyAdapter,
  type ConnectorAdapter,
} from "../connectors/types.js";
import { verifyTraceChain } from "../crypto/hash-chain.js";
import { verifySignedReceipt } from "../crypto/receipt-signer.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const makeIntegration = (
  id: string,
  connectorType: DecryptedIntegration["connectorType"]
): DecryptedIntegration => ({
  id,
  workspaceId: "00000000-0000-0000-0000-000000000001",
  name: connectorType,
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

describe("ErasureOrchestrator full lifecycle", () => {
  it("pauses at POLICY_GATED for dispute holds, resumes on approval, quarantines stale vector, and certifies on retry", async () => {
    let vectorResidual = true;
    const ledger = new InMemoryLedgerStore();

    const adapters: Record<string, ConnectorAdapter> = {
      POSTGRES: {
        connectorType: "POSTGRES",
        async discover() {
          return [
            {
              entityName: "app_users",
              dataCategory: "USER_PROFILE",
              recordCount: 1,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
          ];
        },
        async executeMutation() {
          return {
            mutatedCount: 1,
            actionApplied: "ERASE",
            summary: "Deleted user profile",
          };
        },
        async verifyAbsent() {
          return {
            verifiedEmpty: true,
            residualCount: 0,
            diagnosticSummary: "app_users: clean",
          };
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
              legalHoldReason: "Open dispute dp_99301",
              statutoryRetentionDetected: true,
            },
          ];
        },
        async executeMutation() {
          return {
            mutatedCount: 0,
            actionApplied: "HOLD_BLOCKED",
            summary: "Preserved dispute hold",
          };
        },
        async verifyAbsent() {
          return {
            verifiedEmpty: true,
            residualCount: 0,
            diagnosticSummary: "stripe_disputes: held cleanly",
          };
        },
      },
      UPSTASH_VECTOR: {
        connectorType: "UPSTASH_VECTOR",
        async discover() {
          return [
            {
              entityName: "rag_chunks",
              dataCategory: "SEARCH_INDEX_ENTRY",
              recordCount: 3,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
          ];
        },
        async executeMutation(_int, _e, _a, _h, ctx) {
          if (ctx.chaosProfile !== "STALE_VECTOR_RESIDUAL") {
            vectorResidual = false;
          }
          return {
            mutatedCount: 3,
            actionApplied: "ERASE",
            summary: "Purged vector chunks",
          };
        },
        async verifyAbsent() {
          if (vectorResidual) {
            return {
              verifiedEmpty: false,
              residualCount: 1,
              similarityScore: 0.89,
              failureCode: "STALE_VECTOR_RESIDUAL",
              diagnosticSummary: "Residual chunk vec_03 (0.89)",
            };
          }
          return {
            verifiedEmpty: true,
            residualCount: 0,
            diagnosticSummary: "rag_chunks: clean",
          };
        },
      },
    };

    const integrations = [
      makeIntegration("int-pg", "POSTGRES"),
      makeIntegration("int-stripe", "STRIPE"),
      makeIntegration("int-vec", "UPSTASH_VECTOR"),
    ];

    const orchestrator = new ErasureOrchestrator({
      ledger,
      loadIntegrations: async () => integrations,
      loadRules: async () => [],
      aliasLookup: async () => ({ resolvedUserId: "usr_00005", aliases: [] }),
      getReadOnlyAdapter: (t) => asReadOnlyAdapter(adapters[t]),
      getWriteAdapter: (t) => adapters[t],
      retryOptions: { sleepFn: async () => {} },
    });

    // Step 1: Start job -> pauses at POLICY_GATED due to Stripe open dispute
    const gated = await orchestrator.startJob({
      subjectIdentifier: "thabo.chevalier.5@fastmail.test",
      identifierType: "EMAIL",
      chaosProfile: "STALE_VECTOR_RESIDUAL",
    });
    expect(gated.job.state).toBe("POLICY_GATED");
    expect(gated.receipt).toBeNull();

    // Step 2: Operator approves -> executes, catches stale vector -> QUARANTINED
    const quarantined = await orchestrator.approveAndResumeJob({
      jobId: gated.job.id,
      approverIdentifier: "dpo@acme.io",
    });
    expect(quarantined.job.state).toBe("QUARANTINED");
    expect(quarantined.quarantineItems).toHaveLength(1);
    expect(quarantined.receipt).toBeNull();

    const vecNode = quarantined.nodes.find((n) => n.storeType === "UPSTASH_VECTOR")!;

    // Step 3: Operator clicks Retry Purge -> clears residual & certifies
    const certified = await orchestrator.retryNodeAndVerify({
      jobId: gated.job.id,
      nodeId: vecNode.id,
      resolutionNote: "Forced cache purge on Upstash",
      overrideChaos: true,
    });

    expect(certified.job.state).toBe("CERTIFIED");
    expect(certified.receipt).not.toBeNull();
    expect(verifySignedReceipt(certified.receipt!)).toBe(true);

    const chain = verifyTraceChain(certified.traces);
    expect(chain.valid).toBe(true);

    // Confirm zero raw email PII anywhere in stored traces or job record
    const persistedJson = JSON.stringify(certified);
    expect(persistedJson).not.toContain("thabo.chevalier.5@fastmail.test");
    expect(persistedJson).not.toContain("dpo@acme.io");
  });
});
