import { Index } from "@upstash/vector";
import type { PolicyAction } from "@unvector/shared";
import type { DecryptedIntegration } from "../integrations/registry.js";
import type {
  ConnectorAdapter,
  DiscoveredEntity,
  MutationContext,
  MutationResult,
  SubjectHandles,
  VerificationResult,
} from "./types.js";

export interface VectorMatch {
  id: string;
  score: number;
  metadata?: Record<string, unknown>;
  data?: string;
}

export interface VectorClient {
  query(params: {
    data: string;
    topK: number;
    filter?: string;
    includeMetadata?: boolean;
    includeData?: boolean;
  }): Promise<VectorMatch[]>;
  delete(ids: string[]): Promise<{ deleted: number }>;
}

function createUpstashClient(integration: DecryptedIntegration): VectorClient {
  const url = integration.endpoint ?? integration.credentials.url ?? "";
  const token =
    integration.credentials.token ?? integration.credentials.apiKey ?? "";
  if (!url || !token) {
    throw new Error("Upstash Vector integration missing endpoint URL or token");
  }
  const index = new Index({ url, token });
  return {
    async query(params) {
      const res = await index.query({
        data: params.data,
        topK: params.topK,
        filter: params.filter,
        includeMetadata: params.includeMetadata ?? true,
        includeData: params.includeData ?? true,
      });
      return res.map((r) => ({
        id: String(r.id),
        score: r.score,
        metadata: (r.metadata ?? undefined) as Record<string, unknown> | undefined,
        data: typeof r.data === "string" ? r.data : undefined,
      }));
    },
    async delete(ids: string[]) {
      if (ids.length === 0) return { deleted: 0 };
      const res = await index.delete(ids);
      return { deleted: res.deleted };
    },
  };
}

function matchesHandles(match: VectorMatch, handles: SubjectHandles): boolean {
  const meta = match.metadata ?? {};
  const metaValues = Object.values(meta)
    .filter((v): v is string => typeof v === "string")
    .map((v) => v.toLowerCase());

  const needles = [
    handles.subjectHash,
    handles.resolvedUserId,
    handles.primaryValue,
    ...handles.aliases,
  ]
    .filter((v): v is string => Boolean(v))
    .map((v) => v.toLowerCase());

  if (needles.some((n) => metaValues.includes(n))) return true;
  if (match.data) {
    const lowerData = match.data.toLowerCase();
    if (needles.some((n) => lowerData.includes(n))) return true;
  }
  return false;
}

export class UpstashVectorAdapter implements ConnectorAdapter {
  public readonly connectorType = "UPSTASH_VECTOR" as const;

  constructor(private readonly injectedClient?: VectorClient) {}

  private getClient(integration: DecryptedIntegration): VectorClient {
    return this.injectedClient ?? createUpstashClient(integration);
  }

  private async findMatchingVectors(
    client: VectorClient,
    handles: SubjectHandles
  ): Promise<VectorMatch[]> {
    const queries = Array.from(
      new Set([handles.primaryValue, ...handles.aliases, handles.resolvedUserId].filter(Boolean))
    ) as string[];

    const byId = new Map<string, VectorMatch>();
    for (const q of queries) {
      const hits = await client.query({
        data: q,
        topK: 20,
        includeMetadata: true,
        includeData: true,
      });
      for (const hit of hits) {
        if (matchesHandles(hit, handles)) {
          byId.set(hit.id, hit);
        }
      }
    }
    return Array.from(byId.values());
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    const client = this.getClient(integration);
    const matches = await this.findMatchingVectors(client, handles);
    if (matches.length === 0) return [];

    return [
      {
        entityName: "rag_chunks",
        dataCategory: "SEARCH_INDEX_ENTRY",
        recordCount: matches.length,
        dependsOnEntities: handles.resolvedUserId ? ["app_users"] : [],
        legalHoldDetected: false,
        statutoryRetentionDetected: false,
        metadata: { matchedIdsCount: matches.length },
      },
    ];
  }

  async executeMutation(
    integration: DecryptedIntegration,
    entityName: string,
    action: PolicyAction,
    handles: SubjectHandles,
    context: MutationContext
  ): Promise<MutationResult> {
    if (action === "HOLD_BLOCKED") {
      return {
        mutatedCount: 0,
        actionApplied: "HOLD_BLOCKED",
        summary: `${entityName} held under policy`,
      };
    }

    const client = this.getClient(integration);
    const matches = await this.findMatchingVectors(client, handles);
    if (matches.length === 0) {
      return {
        mutatedCount: 0,
        actionApplied: action,
        summary: "No vector chunks matched subject",
      };
    }

    // In stale-vector fault mode, simulate an uncompacted replica chunk surviving delete
    const idsToDelete =
      context.chaosProfile === "STALE_VECTOR_RESIDUAL" && matches.length > 1
        ? matches.slice(0, matches.length - 1).map((m) => m.id)
        : matches.map((m) => m.id);

    const res = await client.delete(idsToDelete);
    return {
      mutatedCount: res.deleted,
      actionApplied: "ERASE",
      summary: `Deleted ${res.deleted} vector chunks from Upstash index`,
    };
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles
  ): Promise<VerificationResult> {
    const client = this.getClient(integration);
    const threshold = Number(integration.metadata?.similarityThreshold ?? 0.75);
    const probeQuery = [handles.primaryValue, ...handles.aliases].join(" ");

    const hits = await client.query({
      data: probeQuery,
      topK: 10,
      includeMetadata: true,
      includeData: true,
    });

    const residuals = hits.filter(
      (h) => matchesHandles(h, handles) && h.score >= threshold
    );

    if (residuals.length === 0) {
      return {
        verifiedEmpty: true,
        residualCount: 0,
        diagnosticSummary: `${entityName}: similarity probe confirmed 0 residual embeddings (threshold ${threshold})`,
      };
    }

    const topHit = residuals.reduce((a, b) => (b.score > a.score ? b : a));
    return {
      verifiedEmpty: false,
      residualCount: residuals.length,
      similarityScore: Number(topHit.score.toFixed(3)),
      failureCode: "STALE_VECTOR_RESIDUAL",
      diagnosticSummary: `${entityName}: adversarial similarity probe caught ${residuals.length} residual chunk(s) (top id=${topHit.id}, score=${topHit.score.toFixed(3)} >= ${threshold})`,
    };
  }
}
