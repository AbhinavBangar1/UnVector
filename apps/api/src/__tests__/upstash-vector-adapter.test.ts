import { describe, expect, it } from "vitest";
import { asReadOnlyAdapter, type SubjectHandles } from "../connectors/types.js";
import {
  UpstashVectorAdapter,
  type VectorClient,
  type VectorMatch,
} from "../connectors/upstash-vector.adapter.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const mockVectorIntegration: DecryptedIntegration = {
  id: "22222222-2222-2222-2222-222222222222",
  workspaceId: "00000000-0000-0000-0000-000000000001",
  name: "Upstash Production RAG",
  connectorType: "UPSTASH_VECTOR",
  endpoint: "https://us1.upstash.io",
  lookupKey: "subject_hash",
  defaultPolicy: "ERASE",
  credentialKeys: ["token"],
  credentials: { token: "tok_test" },
  metadata: { similarityThreshold: 0.75 },
  status: "CONNECTED",
  lastLatencyMs: 20,
  lastTestedAt: null,
  createdAt: new Date().toISOString(),
};

function createFakeVectorClient(initial: VectorMatch[]): VectorClient {
  const store = new Map(initial.map((m) => [m.id, m]));
  return {
    async query() {
      return Array.from(store.values());
    },
    async delete(ids: string[]) {
      let deleted = 0;
      for (const id of ids) {
        if (store.delete(id)) deleted++;
      }
      return { deleted };
    },
  };
}

describe("UpstashVectorAdapter", () => {
  const handles: SubjectHandles = {
    subjectHash: "v1:de1b8357",
    identifierType: "EMAIL",
    primaryValue: "chidi.chevalier.4@proton.test",
    aliases: ["chidi.legacy4@proton.test"],
    resolvedUserId: "usr_00004",
  };

  it("discovers, deletes, and verifies clean removal via similarity probe", async () => {
    const client = createFakeVectorClient([
      {
        id: "vec_4_1",
        score: 0.94,
        metadata: { user_id: "usr_00004" },
        data: "RAG memory for Chidi",
      },
      {
        id: "vec_4_2",
        score: 0.88,
        metadata: { untagged_legacy_ref: "chidi.legacy4@proton.test" },
        data: "Legacy alias chunk",
      },
    ]);

    const adapter = new UpstashVectorAdapter(client);
    const ro = asReadOnlyAdapter(adapter);

    const discovered = await ro.discover(mockVectorIntegration, handles);
    expect(discovered).toHaveLength(1);
    expect(discovered[0].recordCount).toBe(2);

    const mut = await adapter.executeMutation(
      mockVectorIntegration,
      "rag_chunks",
      "ERASE",
      handles,
      { jobId: "j1", nodeId: "n1", idempotencyKey: "j1:n1" }
    );
    expect(mut.mutatedCount).toBe(2);

    const ver = await ro.verifyAbsent(mockVectorIntegration, "rag_chunks", handles);
    expect(ver.verifiedEmpty).toBe(true);
    expect(ver.residualCount).toBe(0);
  });

  it("catches residual stale embeddings after delete returns 200 OK without logging PII", async () => {
    const client = createFakeVectorClient([
      {
        id: "vec_4_1",
        score: 0.93,
        metadata: { user_id: "usr_00004" },
        data: "Primary chunk",
      },
      {
        id: "vec_4_stale_03",
        score: 0.912,
        metadata: { untagged_legacy_ref: "chidi.legacy4@proton.test" },
        data: "Orphaned chunk for chidi.legacy4@proton.test",
      },
    ]);

    const adapter = new UpstashVectorAdapter(client);
    const mut = await adapter.executeMutation(
      mockVectorIntegration,
      "rag_chunks",
      "ERASE",
      handles,
      {
        jobId: "j2",
        nodeId: "n2",
        idempotencyKey: "j2:n2",
        chaosProfile: "STALE_VECTOR_RESIDUAL",
      }
    );
    expect(mut.mutatedCount).toBe(1);

    const ver = await adapter.verifyAbsent(mockVectorIntegration, "rag_chunks", handles);
    expect(ver.verifiedEmpty).toBe(false);
    expect(ver.residualCount).toBe(1);
    expect(ver.similarityScore).toBe(0.912);
    expect(ver.failureCode).toBe("STALE_VECTOR_RESIDUAL");
    expect(ver.diagnosticSummary).not.toContain("chidi.legacy4@proton.test");
    expect(ver.diagnosticSummary).not.toContain("chidi.chevalier.4@proton.test");
  });
});
