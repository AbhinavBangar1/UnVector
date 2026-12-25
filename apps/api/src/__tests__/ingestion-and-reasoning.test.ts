import { describe, expect, it } from "vitest";
import { runIngestionAgent } from "../agents/ingestion.agent.js";
import { ReasoningProvider } from "../agents/reasoning.provider.js";
import { GENESIS_HASH, verifyTraceChain } from "../crypto/hash-chain.js";

describe("Ingestion & Historical Alias Resolver + ReasoningProvider", () => {
  it("resolves historical aliases in RAM without leaking raw PII into traces", async () => {
    const out = await runIngestionAgent({
      jobId: "job_ingest_01",
      rawRequest: {
        subjectIdentifier: "rina.chevalier.2@northstar.test",
        identifierType: "EMAIL",
        jurisdiction: "GDPR_ART_17",
      },
      aliasLookup: async () => ({
        resolvedUserId: "usr_00002",
        aliases: ["rina.chevalier.legacy2@northstar.test", "+81555100001"],
      }),
    });

    expect(out.subjectHash.startsWith("v1:")).toBe(true);
    expect(out.aliasCount).toBe(2);
    expect(out.handles.resolvedUserId).toBe("usr_00002");
    expect(out.trace.prevTraceHash).toBe(GENESIS_HASH);

    const traceJson = JSON.stringify(out.trace);
    expect(traceJson).not.toContain("rina.chevalier.2@northstar.test");
    expect(traceJson).not.toContain("rina.chevalier.legacy2@northstar.test");
    expect(traceJson).not.toContain("usr_00002");

    const chainCheck = verifyTraceChain([out.trace]);
    expect(chainCheck.valid).toBe(true);
  });

  it("provides deterministic structured fallback when LLM keys are absent", async () => {
    const reasoning = new ReasoningProvider();

    const col = await reasoning.classifyUnknownSchemaField(
      "rag_docs",
      "embedding_vector"
    );
    expect(col.dataCategory).toBe("SEARCH_INDEX_ENTRY");

    const pol = await reasoning.explainPolicyDecision({
      entityName: "stripe_disputes",
      dataCategory: "LEGAL_HOLD_RECORD",
      action: "HOLD_BLOCKED",
      legalHold: true,
    });
    expect(pol.headline).toContain("hold");

    const adv = await reasoning.summarizeFailureForOperator({
      storeType: "UPSTASH_VECTOR",
      entityName: "rag_chunks",
      failureCode: "STALE_VECTOR_RESIDUAL",
      diagnosticSummary: "Residual hit for rina@test.com",
    });
    expect(adv.recommendedAction).toContain("Retry Purge");
  });
});
