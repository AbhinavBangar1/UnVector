import crypto from "node:crypto";
import type { AgentTrace, ConnectorType, DagNode } from "@unvector/shared";
import { getReadOnlyAdapter } from "../connectors/index.js";
import type {
  DiscoveredEntity,
  ReadOnlyAdapter,
  SubjectHandles,
} from "../connectors/types.js";
import { buildTraceEntry } from "../crypto/hash-chain.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import type { DecryptedIntegration } from "../integrations/registry.js";
import { makeIdempotencyKey } from "../resilience/idempotency-store.js";

export interface RawDiscoveredItem {
  nodeId: string;
  integration: DecryptedIntegration;
  entity: DiscoveredEntity;
}

export interface DiscoveryOutput {
  items: RawDiscoveredItem[];
  nodes: DagNode[];
  totalRecords: number;
  trace: AgentTrace;
}

/**
 * Agent 2: Read-Only Discovery & Lineage Planner.
 * Queries active workspace integrations (Postgres first to resolve userId handles,
 * then fans out across remaining connected stores) and builds a dependency-ordered DAG.
 */
export async function runDiscoveryAgent(params: {
  jobId: string;
  integrations: DecryptedIntegration[];
  handles: SubjectHandles;
  prevTraceHash: string;
  getAdapter?: (type: ConnectorType) => ReadOnlyAdapter;
}): Promise<DiscoveryOutput> {
  const start = Date.now();
  const resolveAdapter = params.getAdapter ?? getReadOnlyAdapter;

  const pgIntegrations = params.integrations.filter(
    (i) => i.connectorType === "POSTGRES"
  );
  const otherIntegrations = params.integrations.filter(
    (i) => i.connectorType !== "POSTGRES"
  );

  const rawItems: RawDiscoveredItem[] = [];

  const scanIntegration = async (integration: DecryptedIntegration) => {
    const ro = resolveAdapter(integration.connectorType);
    const entities = await ro.discover(integration, params.handles);
    for (const entity of entities) {
      rawItems.push({
        nodeId: crypto.randomUUID(),
        integration,
        entity,
      });
    }
  };

  // 1. Scan relational sources first so resolvedUserId enriches downstream lookups
  for (const pg of pgIntegrations) {
    await scanIntegration(pg);
  }

  // 2. Scan remaining connected integrations concurrently
  await Promise.all(otherIntegrations.map((i) => scanIntegration(i)));

  // Map entityName -> nodeId within same integration to resolve topological DAG edges
  const entityLookup = new Map<string, string>();
  for (const item of rawItems) {
    entityLookup.set(`${item.integration.id}:${item.entity.entityName}`, item.nodeId);
  }

  const nodes: DagNode[] = rawItems.map(({ nodeId, integration, entity }) => {
    const dependsOn = entity.dependsOnEntities
      .map((depName) => entityLookup.get(`${integration.id}:${depName}`))
      .filter((id): id is string => Boolean(id));

    return {
      id: nodeId,
      jobId: params.jobId,
      integrationId: integration.id,
      storeType: integration.connectorType,
      entityName: entity.entityName,
      recordCount: entity.recordCount,
      dependsOn,
      policyAction: integration.defaultPolicy,
      policyReason: "Pending policy gatekeeper evaluation",
      status: "PENDING",
      idempotencyKey: makeIdempotencyKey(params.jobId, nodeId),
      retryCount: 0,
      requiresApproval: false,
      approvedByHash: null,
      latencyMs: 0,
    };
  });

  const totalRecords = nodes.reduce((sum, n) => sum + n.recordCount, 0);

  const trace = buildTraceEntry({
    prevTraceHash: params.prevTraceHash,
    jobId: params.jobId,
    nodeId: null,
    agentRole: "DISCOVERY_PLANNER",
    toolScope: "READ_ONLY",
    attemptId: `${params.jobId}:discover:1`,
    summary: `Scanned ${params.integrations.length} active integration(s); mapped ${nodes.length} DAG node(s) covering ${totalRecords} record(s)`,
    inputHash: sha256Hex({
      integrationIds: params.integrations.map((i) => i.id),
      subjectHash: params.handles.subjectHash,
    }),
    outputHash: sha256Hex({
      nodeCount: nodes.length,
      totalRecords,
      entities: nodes.map((n) => ({ id: n.id, entity: n.entityName, deps: n.dependsOn })),
    }),
    latencyMs: Date.now() - start,
  });

  return {
    items: rawItems,
    nodes,
    totalRecords,
    trace,
  };
}
