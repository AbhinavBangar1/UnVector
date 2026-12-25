import { describe, expect, it } from "vitest";
import { runDiscoveryAgent } from "../agents/discovery.agent.js";
import { runExecutorSwarmAgent } from "../agents/executor.agent.js";
import { runIngestionAgent } from "../agents/ingestion.agent.js";
import { runPolicyGatekeeperAgent } from "../agents/policy.agent.js";
import { runAdversarialVerifierAgent } from "../agents/verifier.agent.js";
import { ConnectorHttpError } from "../connectors/hubspot.adapter.js";
import {
  asReadOnlyAdapter,
  type ConnectorAdapter,
} from "../connectors/types.js";
import { verifyTraceChain } from "../crypto/hash-chain.js";
import { verifySignedReceipt } from "../crypto/receipt-signer.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const makeInt = (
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
  lastLatencyMs: 12,
  lastTestedAt: null,
  createdAt: new Date().toISOString(),
});

describe("Executor Swarm & Adversarial Verifier end-to-end", () => {
  it("recovers from 429, catches stale vector in Quarantine, then certifies after remediation", async () => {
    let staleVectorStillPresent = true;
    let hubspotAttempts = 0;
    const mutationOrder: string[] = [];

    const adapters: Record<string, ConnectorAdapter> = {
      POSTGRES: {
        connectorType: "POSTGRES",
        async discover(_int, handles) {
          handles.resolvedUserId = "usr_00004";
          return [
            {
              entityName: "app_support_tickets",
              dataCategory: "SUPPORT_MESSAGE",
              recordCount: 1,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
            {
              entityName: "app_users",
              dataCategory: "USER_PROFILE",
              recordCount: 1,
              dependsOnEntities: ["app_support_tickets"],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
          ];
        },
        async executeMutation(_int, entityName) {
          mutationOrder.push(entityName);
          return {
            mutatedCount: 1,
            actionApplied: "ERASE",
            summary: `Deleted ${entityName}`,
          };
        },
        async verifyAbsent(_int, entityName) {
          return {
            verifiedEmpty: true,
            residualCount: 0,
            diagnosticSummary: `${entityName}: clean`,
          };
        },
      },
      HUBSPOT_CRM: {
        connectorType: "HUBSPOT_CRM",
        async discover() {
          return [
            {
              entityName: "hubspot_contacts",
              dataCategory: "MARKETING_PROFILE",
              recordCount: 1,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
          ];
        },
        async executeMutation() {
          hubspotAttempts++;
          if (hubspotAttempts === 1) {
            throw new ConnectorHttpError(429, "Rate limited", 5);
          }
          mutationOrder.push("hubspot_contacts");
          return {
            mutatedCount: 1,
            actionApplied: "ERASE",
            summary: "Deleted HubSpot contact",
          };
        },
        async verifyAbsent() {
          return {
            verifiedEmpty: true,
            residualCount: 0,
            diagnosticSummary: "hubspot_contacts: clean",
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
              recordCount: 2,
              dependsOnEntities: [],
              legalHoldDetected: false,
              statutoryRetentionDetected: false,
            },
          ];
        },
        async executeMutation() {
          mutationOrder.push("rag_chunks");
          return {
            mutatedCount: 1,
            actionApplied: "ERASE",
            summary: "Deleted primary vector chunk",
          };
        },
        async verifyAbsent() {
          if (staleVectorStillPresent) {
            return {
              verifiedEmpty: false,
              residualCount: 1,
              similarityScore: 0.91,
              failureCode: "STALE_VECTOR_RESIDUAL",
              diagnosticSummary: "Residual vector chunk vec_4_stale_03 (0.91)",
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
      makeInt("int-pg", "POSTGRES"),
      makeInt("int-hs", "HUBSPOT_CRM"),
      makeInt("int-vec", "UPSTASH_VECTOR"),
    ];
    const integrationsById = new Map(integrations.map((i) => [i.id, i]));

    // 1. Ingestion
    const ing = await runIngestionAgent({
      jobId: "job_e2e_1",
      rawRequest: {
        subjectIdentifier: "chidi.chevalier.4@proton.test",
        identifierType: "EMAIL",
      },
      aliasLookup: async () => ({ resolvedUserId: "usr_00004", aliases: [] }),
    });

    // 2. Discovery (Read-Only)
    const disc = await runDiscoveryAgent({
      jobId: "job_e2e_1",
      integrations,
      handles: ing.handles,
      prevTraceHash: ing.trace.traceHash,
      getAdapter: (t) => asReadOnlyAdapter(adapters[t]),
    });

    // 3. Policy
    const pol = await runPolicyGatekeeperAgent({
      jobId: "job_e2e_1",
      items: disc.items,
      nodes: disc.nodes,
      prevTraceHash: disc.trace.traceHash,
    });

    // 4. Executor Swarm
    const exec = await runExecutorSwarmAgent({
      jobId: "job_e2e_1",
      nodes: pol.nodes,
      integrationsById,
      handles: ing.handles,
      prevTraceHash: pol.trace.traceHash,
      retryOptions: { sleepFn: async () => {} },
      getAdapter: (t) => adapters[t],
    });

    // Dependency order: app_support_tickets ran before app_users
    expect(mutationOrder.indexOf("app_support_tickets")).toBeLessThan(
      mutationOrder.indexOf("app_users")
    );
    expect(hubspotAttempts).toBe(2);

    // 5. Adversarial Verifier catches stale vector -> QUARANTINED (no receipt issued!)
    const priorTraces = [ing.trace, disc.trace, pol.trace, ...exec.traces];
    const ver1 = await runAdversarialVerifierAgent({
      jobId: "job_e2e_1",
      subjectHash: ing.subjectHash,
      nodes: exec.nodes,
      integrationsById,
      handles: ing.handles,
      priorTraces,
      getAdapter: (t) => asReadOnlyAdapter(adapters[t]),
    });

    expect(ver1.finalState).toBe("QUARANTINED");
    expect(ver1.receipt).toBeNull();
    expect(ver1.quarantineItems).toHaveLength(1);
    expect(ver1.quarantineItems[0].failureCode).toBe("STALE_VECTOR_RESIDUAL");

    // 6. Operator remediates stale vector and re-runs verifier -> CERTIFIED + Ed25519 Receipt
    staleVectorStillPresent = false;
    const allBeforeReverify = [...priorTraces, ...ver1.traces];
    const ver2 = await runAdversarialVerifierAgent({
      jobId: "job_e2e_1",
      subjectHash: ing.subjectHash,
      nodes: ver1.nodes,
      integrationsById,
      handles: ing.handles,
      priorTraces: allBeforeReverify,
      getAdapter: (t) => asReadOnlyAdapter(adapters[t]),
    });

    expect(ver2.finalState).toBe("CERTIFIED");
    expect(ver2.quarantineItems).toHaveLength(0);
    expect(ver2.receipt).not.toBeNull();
    expect(verifySignedReceipt(ver2.receipt!)).toBe(true);

    const fullChain = verifyTraceChain([...allBeforeReverify, ...ver2.traces]);
    expect(fullChain.valid).toBe(true);
  });
});
