import crypto from "node:crypto";
import {
  assertValidTransition,
  DsarRequestSchema,
  type ConnectorType,
  type DagNode,
  type Jurisdiction,
} from "@unvector/shared";
import { runDiscoveryAgent } from "../agents/discovery.agent.js";
import { runExecutorSwarmAgent } from "../agents/executor.agent.js";
import {
  runIngestionAgent,
  type AliasLookupFn,
} from "../agents/ingestion.agent.js";
import {
  loadWorkspacePolicyRules,
  runPolicyGatekeeperAgent,
  type PolicyRuleRecord,
} from "../agents/policy.agent.js";
import type { ReasoningProvider } from "../agents/reasoning.provider.js";
import { runAdversarialVerifierAgent } from "../agents/verifier.agent.js";
import { getReadOnlyAdapter, getWriteScopedAdapter } from "../connectors/index.js";
import type {
  ConnectorAdapter,
  ReadOnlyAdapter,
  SubjectHandles,
} from "../connectors/types.js";
import { deriveSubjectHash } from "../crypto/subject-hasher.js";
import { notifyJobWebhook } from "../lib/webhook-notifier.js";
import {
  DEFAULT_WORKSPACE_ID,
  listActiveIntegrationsWithCredentials,
  type DecryptedIntegration,
} from "../integrations/registry.js";
import { CircuitBreaker } from "../resilience/circuit-breaker.js";
import {
  InMemoryIdempotencyStore,
  PostgresIdempotencyStore,
  type IdempotencyStore,
} from "../resilience/idempotency-store.js";
import type { RetryOptions } from "../resilience/retry.js";
import {
  InMemoryLedgerStore,
  PostgresLedgerStore,
  type JobRecord,
  type JobSnapshot,
  type LedgerStore,
} from "./ledger-store.js";

export interface OrchestratorDeps {
  ledger?: LedgerStore;
  idempotencyStore?: IdempotencyStore;
  circuitBreaker?: CircuitBreaker;
  aliasLookup?: AliasLookupFn;
  loadIntegrations?: (workspaceId: string) => Promise<DecryptedIntegration[]>;
  loadRules?: (workspaceId: string) => Promise<PolicyRuleRecord[]>;
  getReadOnlyAdapter?: (type: ConnectorType) => ReadOnlyAdapter;
  getWriteAdapter?: (type: ConnectorType) => ConnectorAdapter;
  reasoning?: ReasoningProvider;
  retryOptions?: RetryOptions;
  maxVerifyPolls?: number;
  pollDelayMs?: number;
}

export interface ScanPreviewResult {
  preview: true;
  workspaceId: string;
  subjectHash: string;
  identifierType: string;
  jurisdiction: Jurisdiction;
  chaosProfile: string;
  discoveredCount: number;
  summary: {
    erase: number;
    anonymizeRetain: number;
    holdBlocked: number;
  };
  requiresHitlApproval: boolean;
  nodes: DagNode[];
  traces: import("@unvector/shared").AgentTrace[];
}

/**
 * Deterministic DAG State-Machine Orchestrator.
 * Persists zero-PII ledger transitions while keeping raw handles strictly in RAM.
 */
export class ErasureOrchestrator {
  private readonly ledger: LedgerStore;
  private readonly idempotencyStore: IdempotencyStore;
  private readonly circuitBreaker: CircuitBreaker;
  private readonly handleVault = new Map<string, SubjectHandles>();

  constructor(private readonly deps: OrchestratorDeps = {}) {
    this.ledger = deps.ledger ?? new PostgresLedgerStore();
    this.idempotencyStore =
      deps.idempotencyStore ??
      (deps.ledger instanceof InMemoryLedgerStore
        ? new InMemoryIdempotencyStore()
        : new PostgresIdempotencyStore());
    this.circuitBreaker = deps.circuitBreaker ?? new CircuitBreaker();
  }

  private async getWorkspaceIntegrations(
    workspaceId: string
  ): Promise<DecryptedIntegration[]> {
    const loader =
      this.deps.loadIntegrations ?? listActiveIntegrationsWithCredentials;
    return loader(workspaceId);
  }

  /**
   * Read-only dry run: hashes identifier in RAM, scans connected integrations,
   * and evaluates Policy Gatekeeper without writing to stores or ledger.
   */
  public async previewJob(rawInput: unknown): Promise<ScanPreviewResult> {
    const parsed = DsarRequestSchema.parse(rawInput);
    const workspaceId = parsed.workspaceId ?? DEFAULT_WORKSPACE_ID;
    const previewJobId = crypto.randomUUID();

    const ing = await runIngestionAgent({
      jobId: previewJobId,
      rawRequest: parsed,
      aliasLookup: this.deps.aliasLookup,
    });

    const integrations = await this.getWorkspaceIntegrations(workspaceId);
    const disc = await runDiscoveryAgent({
      jobId: previewJobId,
      integrations,
      handles: ing.handles,
      prevTraceHash: ing.trace.traceHash,
      getAdapter: this.deps.getReadOnlyAdapter ?? getReadOnlyAdapter,
    });

    const rules = this.deps.loadRules
      ? await this.deps.loadRules(workspaceId)
      : await loadWorkspacePolicyRules(workspaceId);

    const policy = await runPolicyGatekeeperAgent({
      jobId: previewJobId,
      items: disc.items,
      nodes: disc.nodes,
      prevTraceHash: disc.trace.traceHash,
      chaosProfile: parsed.chaosProfile,
      rules,
      reasoning: this.deps.reasoning,
    });

    return {
      preview: true,
      workspaceId,
      subjectHash: ing.subjectHash,
      identifierType: ing.identifierType,
      jurisdiction: parsed.jurisdiction,
      chaosProfile: parsed.chaosProfile,
      discoveredCount: disc.totalRecords,
      summary: policy.summary,
      requiresHitlApproval: policy.requiresHitlApproval,
      nodes: policy.nodes,
      traces: [ing.trace, disc.trace, policy.trace],
    };
  }

  public async resetWorkspaceDemoData(
    workspaceId: string = DEFAULT_WORKSPACE_ID
  ): Promise<{ ok: true; workspaceId: string; deletedJobs: number }> {
    this.handleVault.clear();
    const res = await this.ledger.resetWorkspace(workspaceId);
    return { ok: true, workspaceId, deletedJobs: res.deletedJobs };
  }

  public async startJob(rawInput: unknown): Promise<JobSnapshot> {
    const parsed = DsarRequestSchema.parse(rawInput);
    const workspaceId = parsed.workspaceId ?? DEFAULT_WORKSPACE_ID;

    if (parsed.idempotencyKey) {
      const existing = await this.ledger.findJobByIdempotencyKey(
        workspaceId,
        parsed.idempotencyKey
      );
      if (existing) {
        return existing;
      }
    }

    const jobId = crypto.randomUUID();
    const now = new Date().toISOString();

    // 1. INGESTED (Raw PII hashed in memory, aliases resolved to ephemeral RAM vault)
    const ing = await runIngestionAgent({
      jobId,
      rawRequest: parsed,
      aliasLookup: this.deps.aliasLookup,
    });
    this.handleVault.set(jobId, ing.handles);

    const job: JobRecord = {
      id: jobId,
      workspaceId,
      subjectHash: ing.subjectHash,
      identifierType: ing.identifierType,
      jurisdiction: parsed.jurisdiction,
      chaosProfile: parsed.chaosProfile,
      state: "INGESTED",
      discoveredCount: 0,
      hitlApprovedByHash: null,
      origin: parsed.origin,
      requestIdempotencyKey: parsed.idempotencyKey ?? null,
      webhookUrl: parsed.webhookUrl ?? null,
      createdAt: now,
      updatedAt: now,
    };
    await this.ledger.createJob(job);
    await this.ledger.appendTraces([ing.trace]);

    // 2. DISCOVERED (Read-Only scan across dynamic workspace integrations)
    const integrations = await this.getWorkspaceIntegrations(workspaceId);
    const disc = await runDiscoveryAgent({
      jobId,
      integrations,
      handles: ing.handles,
      prevTraceHash: ing.trace.traceHash,
      getAdapter: this.deps.getReadOnlyAdapter ?? getReadOnlyAdapter,
    });

    assertValidTransition("INGESTED", "DISCOVERED");
    await this.ledger.updateJobState(jobId, "DISCOVERED", {
      discoveredCount: disc.totalRecords,
    });
    await this.ledger.upsertNodes(disc.nodes);
    await this.ledger.appendTraces([disc.trace]);

    // 3. POLICY_GATED (15 compliance rules + dispute/legal-hold detection)
    const rules = this.deps.loadRules
      ? await this.deps.loadRules(workspaceId)
      : await loadWorkspacePolicyRules(workspaceId);

    const policy = await runPolicyGatekeeperAgent({
      jobId,
      items: disc.items,
      nodes: disc.nodes,
      prevTraceHash: disc.trace.traceHash,
      chaosProfile: parsed.chaosProfile,
      rules,
      reasoning: this.deps.reasoning,
    });

    assertValidTransition("DISCOVERED", "POLICY_GATED");
    await this.ledger.updateJobState(jobId, "POLICY_GATED");
    await this.ledger.upsertNodes(policy.nodes);
    await this.ledger.appendTraces([policy.trace]);

    // Pause cleanly for HITL approval or discovery preview if autoExecute=false
    if (!parsed.autoExecute || policy.requiresHitlApproval) {
      const paused = (await this.ledger.getJobSnapshot(jobId))!;
      if (parsed.autoExecute) {
        await notifyJobWebhook(paused);
      }
      return paused;
    }

    return this.executeAndVerify(jobId, integrations, ing.handles);
  }

  public async approveAndResumeJob(params: {
    jobId: string;
    approverIdentifier: string;
    approveNodeIds?: string[];
    overrideHolds?: boolean;
  }): Promise<JobSnapshot> {
    const snapshot = await this.ledger.getJobSnapshot(params.jobId);
    if (!snapshot) throw new Error(`Job ${params.jobId} not found`);

    const handles = this.handleVault.get(params.jobId);
    if (!handles) {
      throw new Error(
        "Ephemeral subject handles expired from RAM; re-initiate DSAR request"
      );
    }

    const { subjectHash: approverHash } = deriveSubjectHash(
      params.approverIdentifier,
      "EMAIL"
    );

    const targetIds = params.approveNodeIds
      ? new Set(params.approveNodeIds)
      : null;

    const updatedNodes: DagNode[] = snapshot.nodes.map((node) => {
      if (node.status !== "AWAITING_APPROVAL") return node;
      if (targetIds && !targetIds.has(node.id)) return node;

      if (node.policyAction === "HOLD_BLOCKED" && !params.overrideHolds) {
        return {
          ...node,
          approvedByHash: approverHash,
          status: "HELD",
        };
      }
      return {
        ...node,
        approvedByHash: approverHash,
        status: "PENDING",
      };
    });

    await this.ledger.updateJobState(params.jobId, "POLICY_GATED", {
      hitlApprovedByHash: approverHash,
    });
    await this.ledger.upsertNodes(updatedNodes);

    const integrations = await this.getWorkspaceIntegrations(
      snapshot.job.workspaceId
    );
    return this.executeAndVerify(params.jobId, integrations, handles);
  }

  public async retryNodeAndVerify(params: {
    jobId: string;
    nodeId: string;
    resolutionNote: string;
    overrideChaos?: boolean;
  }): Promise<JobSnapshot> {
    const snapshot = await this.ledger.getJobSnapshot(params.jobId);
    if (!snapshot) throw new Error(`Job ${params.jobId} not found`);

    const handles = this.handleVault.get(params.jobId);
    if (!handles) {
      throw new Error(
        "Ephemeral subject handles expired from RAM; re-initiate DSAR request"
      );
    }

    const targetNode = snapshot.nodes.find((n) => n.id === params.nodeId);
    if (!targetNode) throw new Error(`Node ${params.nodeId} not found`);

    const integrations = await this.getWorkspaceIntegrations(
      snapshot.job.workspaceId
    );
    const integrationsById = new Map(integrations.map((i) => [i.id, i]));
    const lastTrace = snapshot.traces[snapshot.traces.length - 1];
    const lastTraceHash =
      lastTrace?.traceHash ??
      "sha256:0000000000000000000000000000000000000000000000000000000000000000";

    // Re-run mutation for just this remediated node using a clean retry idempotency suffix
    const remediatedNode: DagNode = {
      ...targetNode,
      idempotencyKey: `${targetNode.idempotencyKey}:remediate_${targetNode.retryCount + 1}`,
      status: "PENDING",
    };

    const exec = await runExecutorSwarmAgent({
      jobId: params.jobId,
      nodes: [remediatedNode],
      integrationsById,
      handles,
      prevTraceHash: lastTraceHash,
      prevTraceCreatedAt: lastTrace?.createdAt,
      chaosProfile: params.overrideChaos ? "NONE" : snapshot.job.chaosProfile,
      idempotencyStore: this.idempotencyStore,
      circuitBreaker: this.circuitBreaker,
      retryOptions: this.deps.retryOptions,
      getAdapter: this.deps.getWriteAdapter ?? getWriteScopedAdapter,
    });

    const mergedNodes = snapshot.nodes.map((n) =>
      n.id === params.nodeId ? { ...exec.nodes[0], idempotencyKey: targetNode.idempotencyKey } : n
    );

    assertValidTransition(snapshot.job.state, "VERIFYING");
    await this.ledger.updateJobState(params.jobId, "VERIFYING");
    await this.ledger.upsertNodes(mergedNodes);
    await this.ledger.appendTraces(exec.traces);
    await this.ledger.resolveQuarantineItem(
      params.jobId,
      params.nodeId,
      params.resolutionNote
    );

    const updatedSnap = (await this.ledger.getJobSnapshot(params.jobId))!;
    const verifier = await runAdversarialVerifierAgent({
      jobId: params.jobId,
      subjectHash: snapshot.job.subjectHash,
      nodes: updatedSnap.nodes,
      integrationsById,
      handles,
      priorTraces: updatedSnap.traces,
      executionFailures: exec.failures,
      chaosProfile: params.overrideChaos ? "NONE" : snapshot.job.chaosProfile,
      maxVerifyPolls: this.deps.maxVerifyPolls ?? 3,
      pollDelayMs: this.deps.pollDelayMs ?? 30,
      getAdapter: this.deps.getReadOnlyAdapter ?? getReadOnlyAdapter,
      reasoning: this.deps.reasoning,
    });

    assertValidTransition("VERIFYING", verifier.finalState);
    await this.ledger.updateJobState(params.jobId, verifier.finalState);
    await this.ledger.upsertNodes(verifier.nodes);
    await this.ledger.appendTraces(verifier.traces);
    if (verifier.quarantineItems.length > 0) {
      await this.ledger.upsertQuarantineItems(verifier.quarantineItems);
    }
    if (verifier.receipt) {
      await this.ledger.saveReceipt(verifier.receipt);
    }

    const finalSnap = (await this.ledger.getJobSnapshot(params.jobId))!;
    await notifyJobWebhook(finalSnap);
    return finalSnap;
  }

  private async executeAndVerify(
    jobId: string,
    integrations: DecryptedIntegration[],
    handles: SubjectHandles
  ): Promise<JobSnapshot> {
    const snap = (await this.ledger.getJobSnapshot(jobId))!;
    const integrationsById = new Map(integrations.map((i) => [i.id, i]));
    const lastTrace = snap.traces[snap.traces.length - 1];
    const lastTraceHash =
      lastTrace?.traceHash ??
      "sha256:0000000000000000000000000000000000000000000000000000000000000000";

    assertValidTransition(snap.job.state, "EXECUTING");
    await this.ledger.updateJobState(jobId, "EXECUTING");

    const exec = await runExecutorSwarmAgent({
      jobId,
      nodes: snap.nodes,
      integrationsById,
      handles,
      prevTraceHash: lastTraceHash,
      prevTraceCreatedAt: lastTrace?.createdAt,
      chaosProfile: snap.job.chaosProfile,
      idempotencyStore: this.idempotencyStore,
      circuitBreaker: this.circuitBreaker,
      retryOptions: this.deps.retryOptions,
      getAdapter: this.deps.getWriteAdapter ?? getWriteScopedAdapter,
    });

    await this.ledger.upsertNodes(exec.nodes);
    await this.ledger.appendTraces(exec.traces);

    for (const guard of exec.externalIdHashes) {
      await this.ledger.saveWebhookGuard({
        workspaceId: snap.job.workspaceId,
        subjectHash: snap.job.subjectHash,
        storeType: guard.storeType,
        externalIdHash: guard.externalIdHash,
      });
    }

    assertValidTransition("EXECUTING", "VERIFYING");
    await this.ledger.updateJobState(jobId, "VERIFYING");

    const verifier = await runAdversarialVerifierAgent({
      jobId,
      subjectHash: snap.job.subjectHash,
      nodes: exec.nodes,
      integrationsById,
      handles,
      priorTraces: [...snap.traces, ...exec.traces],
      executionFailures: exec.failures,
      asyncPollTokens: exec.asyncPollTokens,
      chaosProfile: snap.job.chaosProfile,
      maxVerifyPolls: this.deps.maxVerifyPolls,
      pollDelayMs: this.deps.pollDelayMs,
      getAdapter: this.deps.getReadOnlyAdapter ?? getReadOnlyAdapter,
      reasoning: this.deps.reasoning,
    });

    assertValidTransition("VERIFYING", verifier.finalState);
    await this.ledger.updateJobState(jobId, verifier.finalState);
    await this.ledger.upsertNodes(verifier.nodes);
    await this.ledger.appendTraces(verifier.traces);

    if (verifier.quarantineItems.length > 0) {
      await this.ledger.upsertQuarantineItems(verifier.quarantineItems);
    }
    if (verifier.receipt) {
      await this.ledger.saveReceipt(verifier.receipt);
    }

    const finalSnap = (await this.ledger.getJobSnapshot(jobId))!;
    await notifyJobWebhook(finalSnap);
    return finalSnap;
  }
}
