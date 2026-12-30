import type {
  AgentTrace,
  ChaosProfile,
  ConnectorType,
  DagNode,
} from "@unvector/shared";
import { getWriteScopedAdapter } from "../connectors/index.js";
import type {
  ConnectorAdapter,
  MutationResult,
  SubjectHandles,
} from "../connectors/types.js";
import { buildTraceEntry, nextMonotonicIso } from "../crypto/hash-chain.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import type { DecryptedIntegration } from "../integrations/registry.js";
import { redactPiiText } from "../lib/logger.js";
import { CircuitBreaker } from "../resilience/circuit-breaker.js";
import {
  InMemoryIdempotencyStore,
  makeAttemptId,
  runIdempotent,
  type IdempotencyStore,
} from "../resilience/idempotency-store.js";
import { withExponentialBackoff, type RetryOptions } from "../resilience/retry.js";

export interface ExecutionFailure {
  nodeId: string;
  storeType: ConnectorType;
  entityName: string;
  failureCode: string;
  diagnosticSummary: string;
}

export interface ExecutorOutput {
  nodes: DagNode[];
  traces: AgentTrace[];
  failures: ExecutionFailure[];
  asyncPollTokens: Record<string, string>;
  externalIdHashes: Array<{ storeType: ConnectorType; externalIdHash: string }>;
  lastTraceHash: string;
}

const DONE_FOR_DEPS = new Set([
  "MUTATED",
  "RETAINED",
  "HELD",
  "VERIFIED_EMPTY",
  "QUARANTINED",
]);

/**
 * Agent 4: Write-Scoped Connector Executor Swarm.
 * Executes DAG nodes in topological waves, enforcing constant idempotency keys,
 * per-connector circuit breakers, and jittered exponential backoff.
 */
export async function runExecutorSwarmAgent(params: {
  jobId: string;
  nodes: DagNode[];
  integrationsById: Map<string, DecryptedIntegration>;
  handles: SubjectHandles;
  prevTraceHash: string;
  prevTraceCreatedAt?: string;
  chaosProfile?: ChaosProfile;
  idempotencyStore?: IdempotencyStore;
  circuitBreaker?: CircuitBreaker;
  retryOptions?: RetryOptions;
  getAdapter?: (type: ConnectorType) => ConnectorAdapter;
}): Promise<ExecutorOutput> {
  const resolveAdapter = params.getAdapter ?? getWriteScopedAdapter;
  const idempotencyStore =
    params.idempotencyStore ?? new InMemoryIdempotencyStore();
  const circuitBreaker = params.circuitBreaker ?? new CircuitBreaker();

  const nodeMap = new Map<string, DagNode>(
    params.nodes.map((n) => [n.id, { ...n }])
  );
  const traces: AgentTrace[] = [];
  const failures: ExecutionFailure[] = [];
  const asyncPollTokens: Record<string, string> = {};
  const externalIdHashes: Array<{
    storeType: ConnectorType;
    externalIdHash: string;
  }> = [];

  let lastTraceHash = params.prevTraceHash;
  let lastCreatedAt: string | undefined = params.prevTraceCreatedAt;
  const processed = new Set<string>();

  while (processed.size < nodeMap.size) {
    const runnable = Array.from(nodeMap.values()).filter(
      (n) =>
        !processed.has(n.id) &&
        n.dependsOn.every((depId) => {
          const dep = nodeMap.get(depId);
          return !dep || DONE_FOR_DEPS.has(dep.status);
        })
    );

    // Cycle guard
    if (runnable.length === 0) {
      for (const n of nodeMap.values()) {
        if (!processed.has(n.id)) {
          n.status = "QUARANTINED";
          processed.add(n.id);
          failures.push({
            nodeId: n.id,
            storeType: n.storeType,
            entityName: n.entityName,
            failureCode: "DAG_DEPENDENCY_BLOCKED",
            diagnosticSummary: `${n.entityName} could not run due to unresolved dependency cycle`,
          });
        }
      }
      break;
    }

    const waveResults = await Promise.all(
      runnable.map(async (node) => {
        const start = Date.now();

        if (
          node.status === "HELD" ||
          (node.policyAction === "HOLD_BLOCKED" && !node.approvedByHash)
        ) {
          node.status = "HELD";
          node.latencyMs = Date.now() - start;
          return {
            node,
            attempt: 1,
            summary: `Skipped ${node.entityName}: protected under legal/dispute hold`,
            outputPayload: { status: "HELD" },
          };
        }

        const integration = node.integrationId
          ? params.integrationsById.get(node.integrationId)
          : undefined;
        if (!integration) {
          node.status = "QUARANTINED";
          node.latencyMs = Date.now() - start;
          const failure: ExecutionFailure = {
            nodeId: node.id,
            storeType: node.storeType,
            entityName: node.entityName,
            failureCode: "INTEGRATION_MISSING",
            diagnosticSummary: `Active integration missing for ${node.entityName}`,
          };
          return {
            node,
            attempt: 1,
            summary: failure.diagnosticSummary,
            outputPayload: { error: failure.failureCode },
            failure,
          };
        }

        const adapter = resolveAdapter(node.storeType);
        let attemptsUsed = 1;

        try {
          const idemResult = await runIdempotent(
            idempotencyStore,
            {
              jobId: params.jobId,
              nodeId: node.id,
              idempotencyKey: node.idempotencyKey,
            },
            async () => {
              const backedOff = await withExponentialBackoff<MutationResult>(
                async (attempt) => {
                  attemptsUsed = attempt;
                  return circuitBreaker.execute(integration.id, () =>
                    adapter.executeMutation(
                      integration,
                      node.entityName,
                      node.policyAction,
                      params.handles,
                      {
                        jobId: params.jobId,
                        nodeId: node.id,
                        idempotencyKey: node.idempotencyKey,
                        chaosProfile: params.chaosProfile,
                      }
                    )
                  );
                },
                {
                  maxAttempts: 4,
                  baseDelayMs: 40,
                  maxDelayMs: 400,
                  jitterMs: 20,
                  ...params.retryOptions,
                }
              );
              return backedOff.result;
            }
          );

          node.retryCount += Math.max(0, attemptsUsed - 1);
          node.latencyMs = Date.now() - start;

          if (idemResult.deduplicated) {
            node.status =
              node.policyAction === "ANONYMIZE_RETAIN" ? "RETAINED" : "MUTATED";
            return {
              node,
              attempt: attemptsUsed,
              summary: `Idempotent replay skipped duplicate write for ${node.entityName} (${node.idempotencyKey})`,
              outputPayload: {
                deduplicated: true,
                responseHash: idemResult.responseHash,
              },
            };
          }

          const mut = idemResult.result!;
          node.status =
            mut.actionApplied === "HOLD_BLOCKED"
              ? "HELD"
              : mut.actionApplied === "ANONYMIZE_RETAIN" ||
                  mut.actionApplied === "REDACTED" ||
                  mut.actionApplied === "TOMBSTONED"
                ? "RETAINED"
                : "MUTATED";

          if (mut.asyncPollToken) {
            asyncPollTokens[node.id] = mut.asyncPollToken;
          }
          if (mut.externalIdHash) {
            externalIdHashes.push({
              storeType: node.storeType,
              externalIdHash: mut.externalIdHash,
            });
          }

          return {
            node,
            attempt: attemptsUsed,
            summary: `${mut.summary}${node.retryCount > 0 ? ` (recovered after ${node.retryCount} retries)` : ""}`,
            outputPayload: {
              mutatedCount: mut.mutatedCount,
              actionApplied: mut.actionApplied,
              retryCount: node.retryCount,
            },
          };
        } catch (err) {
          node.retryCount += Math.max(0, attemptsUsed - 1);
          node.status = "QUARANTINED";
          node.latencyMs = Date.now() - start;
          const safeMsg = redactPiiText(
            err instanceof Error ? err.message : "Execution failed"
          );
          const failure: ExecutionFailure = {
            nodeId: node.id,
            storeType: node.storeType,
            entityName: node.entityName,
            failureCode: "EXECUTOR_RETRIES_EXHAUSTED",
            diagnosticSummary: `${node.entityName}: ${safeMsg}`,
          };
          return {
            node,
            attempt: attemptsUsed,
            summary: failure.diagnosticSummary,
            outputPayload: { error: failure.failureCode, retries: node.retryCount },
            failure,
          };
        }
      })
    );

    // Append traces deterministically in wave order
    for (const res of waveResults) {
      processed.add(res.node.id);
      if (res.failure) failures.push(res.failure);

      const createdAt = nextMonotonicIso(lastCreatedAt);
      lastCreatedAt = createdAt;
      const trace = buildTraceEntry({
        prevTraceHash: lastTraceHash,
        jobId: params.jobId,
        nodeId: res.node.id,
        agentRole: "CONNECTOR_EXECUTOR",
        toolScope: "WRITE_SCOPED",
        attemptId: makeAttemptId(params.jobId, res.node.id, res.attempt),
        summary: res.summary,
        inputHash: sha256Hex({
          idempotencyKey: res.node.idempotencyKey,
          policyAction: res.node.policyAction,
        }),
        outputHash: sha256Hex(res.outputPayload),
        latencyMs: res.node.latencyMs,
        createdAt,
      });
      traces.push(trace);
      lastTraceHash = trace.traceHash;
    }
  }

  return {
    nodes: Array.from(nodeMap.values()),
    traces,
    failures,
    asyncPollTokens,
    externalIdHashes,
    lastTraceHash,
  };
}
