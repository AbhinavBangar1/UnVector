import crypto from "node:crypto";
import type {
  AgentTrace,
  ChaosProfile,
  ConnectorType,
  DagNode,
  QuarantineItem,
  SignedReceipt,
} from "@unvector/shared";
import { getReadOnlyAdapter } from "../connectors/index.js";
import type { ReadOnlyAdapter, SubjectHandles } from "../connectors/types.js";
import {
  buildTraceEntry,
  computeMerkleRoot,
  nextMonotonicIso,
  verifyTraceChain,
} from "../crypto/hash-chain.js";
import { signReceiptPayload } from "../crypto/receipt-signer.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import type { DecryptedIntegration } from "../integrations/registry.js";
import { redactPiiText } from "../lib/logger.js";
import type { ExecutionFailure } from "./executor.agent.js";
import { ReasoningProvider } from "./reasoning.provider.js";

export interface VerifierOutput {
  finalState: "CERTIFIED" | "QUARANTINED";
  nodes: DagNode[];
  traces: AgentTrace[];
  quarantineItems: QuarantineItem[];
  receipt: SignedReceipt | null;
  lastTraceHash: string;
}

/**
 * Agent 5: Adversarial Verifier & Receipt Compiler (READ-ONLY).
 * Independently re-queries every mutated store (including vector similarity probes
 * and PostHog async polling). Routes any residuals/failures to Quarantine, or
 * issues an Ed25519 signed Compliance Certificate once 100% of non-held nodes pass.
 */
export async function runAdversarialVerifierAgent(params: {
  jobId: string;
  subjectHash: string;
  nodes: DagNode[];
  integrationsById: Map<string, DecryptedIntegration>;
  handles: SubjectHandles;
  priorTraces: AgentTrace[];
  executionFailures?: ExecutionFailure[];
  asyncPollTokens?: Record<string, string>;
  chaosProfile?: ChaosProfile;
  maxVerifyPolls?: number;
  pollDelayMs?: number;
  getAdapter?: (type: ConnectorType) => ReadOnlyAdapter;
  reasoning?: ReasoningProvider;
}): Promise<VerifierOutput> {
  const resolveAdapter = params.getAdapter ?? getReadOnlyAdapter;
  const reasoning = params.reasoning ?? new ReasoningProvider();
  const maxPolls = params.maxVerifyPolls ?? 2;
  const pollDelayMs = params.pollDelayMs ?? 30;

  const updatedNodes = params.nodes.map((n) => ({ ...n }));
  const newTraces: AgentTrace[] = [];
  const quarantineItems: QuarantineItem[] = [];

  let lastTraceHash =
    params.priorTraces.length > 0
      ? params.priorTraces[params.priorTraces.length - 1].traceHash
      : "sha256:0000000000000000000000000000000000000000000000000000000000000000";
  let lastCreatedAt =
    params.priorTraces.length > 0
      ? params.priorTraces[params.priorTraces.length - 1].createdAt
      : undefined;

  const failureMap = new Map(
    (params.executionFailures ?? []).map((f) => [f.nodeId, f])
  );

  for (const node of updatedNodes) {
    if (node.status === "HELD") continue;

    // Route executor failures directly to Quarantine with diagnostic guidance
    const execFailure = failureMap.get(node.id);
    if (node.status === "QUARANTINED" && execFailure) {
      const advice = await reasoning.summarizeFailureForOperator({
        storeType: node.storeType,
        entityName: node.entityName,
        failureCode: execFailure.failureCode,
        diagnosticSummary: execFailure.diagnosticSummary,
      });
      quarantineItems.push({
        id: crypto.randomUUID(),
        jobId: params.jobId,
        nodeId: node.id,
        storeType: node.storeType,
        entityName: node.entityName,
        failureCode: execFailure.failureCode,
        diagnosticSummary: `${execFailure.diagnosticSummary} — ${advice.recommendedAction}`,
        residualCount: node.recordCount,
        similarityScore: null,
        resolutionNote: null,
        resolvedAt: null,
      });
      continue;
    }

    const integration = node.integrationId
      ? params.integrationsById.get(node.integrationId)
      : undefined;
    if (!integration) continue;

    const ro = resolveAdapter(node.storeType);
    const start = Date.now();
    const pollToken = params.asyncPollTokens?.[node.id];

    let verification = await ro.verifyAbsent(integration, node.entityName, params.handles, {
      chaosProfile: params.chaosProfile,
      pollToken,
      pollAttempt: 1,
    });

    // Bounded async verification polling (e.g. PostHog 202 Accepted queue)
    let attempt = 1;
    while (verification.asyncPending && attempt < maxPolls) {
      attempt++;
      if (pollDelayMs > 0) {
        await new Promise((r) => setTimeout(r, pollDelayMs));
      }
      verification = await ro.verifyAbsent(integration, node.entityName, params.handles, {
        chaosProfile: params.chaosProfile,
        pollToken,
        pollAttempt: attempt,
      });
    }

    const safeDiag = redactPiiText(verification.diagnosticSummary);

    if (verification.verifiedEmpty) {
      if (node.policyAction !== "ANONYMIZE_RETAIN") {
        node.status = "VERIFIED_EMPTY";
      } else {
        node.status = "RETAINED";
      }
    } else {
      node.status = "QUARANTINED";
      const advice = await reasoning.summarizeFailureForOperator({
        storeType: node.storeType,
        entityName: node.entityName,
        failureCode: verification.failureCode ?? "VERIFICATION_FAILED",
        diagnosticSummary: safeDiag,
      });

      quarantineItems.push({
        id: crypto.randomUUID(),
        jobId: params.jobId,
        nodeId: node.id,
        storeType: node.storeType,
        entityName: node.entityName,
        failureCode: verification.failureCode ?? "VERIFICATION_FAILED",
        diagnosticSummary: `${safeDiag} — ${advice.recommendedAction}`,
        residualCount: verification.residualCount,
        similarityScore: verification.similarityScore ?? null,
        resolutionNote: null,
        resolvedAt: null,
      });
    }

    const createdAt = nextMonotonicIso(lastCreatedAt);
    lastCreatedAt = createdAt;
    const trace = buildTraceEntry({
      prevTraceHash: lastTraceHash,
      jobId: params.jobId,
      nodeId: node.id,
      agentRole: "ADVERSARIAL_VERIFIER",
      toolScope: "READ_ONLY",
      attemptId: `${params.jobId}:${node.id}:verify_${attempt}`,
      summary: safeDiag,
      inputHash: sha256Hex({
        nodeId: node.id,
        storeType: node.storeType,
        pollAttempt: attempt,
      }),
      outputHash: sha256Hex({
        verifiedEmpty: verification.verifiedEmpty,
        residualCount: verification.residualCount,
        similarityScore: verification.similarityScore ?? null,
      }),
      latencyMs: Date.now() - start,
      createdAt,
    });
    newTraces.push(trace);
    lastTraceHash = trace.traceHash;
  }

  const allTraces = [...params.priorTraces, ...newTraces];
  const finalState = quarantineItems.length > 0 ? "QUARANTINED" : "CERTIFIED";

  let receipt: SignedReceipt | null = null;
  if (finalState === "CERTIFIED") {
    const chainCheck = verifyTraceChain(allTraces);
    const merkleRoot = computeMerkleRoot(allTraces.map((t) => t.traceHash));

    receipt = signReceiptPayload({
      jobId: params.jobId,
      subjectHash: params.subjectHash,
      merkleRoot,
      nodeCount: updatedNodes.length,
      traceCount: allTraces.length,
      zeroPiiVerified: chainCheck.valid,
    });
  }

  return {
    finalState,
    nodes: updatedNodes,
    traces: newTraces,
    quarantineItems,
    receipt,
    lastTraceHash,
  };
}
