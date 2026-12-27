import { describe, expect, it } from "vitest";
import { runIngestionAgent } from "../agents/ingestion.agent.js";
import { ReasoningProvider } from "../agents/reasoning.provider.js";
import { env } from "../config/env.js";
import { GEMINI_MODEL_CATALOG } from "../config/models.config.js";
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
    const reasoning = new ReasoningProvider({ mode: "deterministic" });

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
    expect(adv.meta?.usedLlm).toBe(false);
  });

  it("throws explicitly in strict mode when no live LLM key is configured", async () => {
    const prevGroq = env.GROQ_API_KEY;
    const prevGemini = env.GEMINI_API_KEY;
    env.GROQ_API_KEY = undefined;
    env.GEMINI_API_KEY = undefined;
    try {
      const strictReasoning = new ReasoningProvider({ mode: "strict" });
      await expect(
        strictReasoning.explainPolicyDecision({
          entityName: "stripe_disputes",
          dataCategory: "LEGAL_HOLD_RECORD",
          action: "HOLD_BLOCKED",
          legalHold: true,
        })
      ).rejects.toThrow(/Strict LLM reasoning failed/);
    } finally {
      env.GROQ_API_KEY = prevGroq;
      env.GEMINI_API_KEY = prevGemini;
    }
  });

  it("cascades across models on 429 cooldown, handles Gemma plain JSON retry, and batches policy explanations", async () => {
    const prevGroq = env.GROQ_API_KEY;
    const prevGemini = env.GEMINI_API_KEY;
    env.GROQ_API_KEY = undefined;
    env.GEMINI_API_KEY = "test-key";

    const calledUrls: string[] = [];
    let callCount = 0;

    const fakeFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      calledUrls.push(url);
      callCount++;

      // Model 1 returns HTTP 429 rate limit
      if (url.includes("gemma-4-26b-a4b-it")) {
        return new Response("Rate limit", { status: 429, headers: { "retry-after": "30" } });
      }
      // Model 2 rejects responseMimeType with 400 first, then succeeds with markdown JSON when retried plain
      const bodyStr = String(init?.body ?? "");
      if (bodyStr.includes("responseMimeType")) {
        return new Response("JSON mode disabled", { status: 400 });
      }
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: '```json\n{"decisions":[{"entityName":"app_users","headline":"Erase profile","explanation":"Permanent GDPR Art. 17 erasure."},{"entityName":"app_orders","headline":"Anonymize ledger","explanation":"7-yr statutory tax retention."}]}\n```',
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    try {
      const cascade = new ReasoningProvider({
        mode: "strict",
        fetchFn: fakeFetch,
        geminiModels: ["gemma-4-26b-a4b-it", "gemma-4-31b-it"],
      });

      const batch = await cascade.explainPolicyDecisionsBatch([
        { entityName: "app_users", dataCategory: "USER_PROFILE", action: "ERASE", legalHold: false },
        { entityName: "app_orders", dataCategory: "SECURITY_AUDIT_LOG", action: "ANONYMIZE_RETAIN", legalHold: false },
      ]);

      expect(batch.get("app_users")?.meta?.usedLlm).toBe(true);
      expect(batch.get("app_users")?.meta?.model).toBe("gemma-4-31b-it");
      expect(batch.get("app_orders")?.explanation).toContain("statutory tax");
      expect(cascade.getCooldownSnapshot()["gemini:gemma-4-26b-a4b-it"]?.reason).toBe("HTTP 429");

      // Next call must skip model 1 (on cooldown) and hit model 2 directly
      const prevLen = calledUrls.length;
      await cascade.explainPolicyDecisionsBatch([
        { entityName: "app_users", dataCategory: "USER_PROFILE", action: "ERASE", legalHold: false },
      ]);
      const secondCallUrls = calledUrls.slice(prevLen);
      expect(secondCallUrls.some((u) => u.includes("gemma-4-26b-a4b-it"))).toBe(false);
      expect(callCount).toBeGreaterThanOrEqual(4);
    } finally {
      env.GROQ_API_KEY = prevGroq;
      env.GEMINI_API_KEY = prevGemini;
    }
  });

  it("routes large prompts straight past Gemma to 250K-TPM Gemini models and registers all 9 configured models", async () => {
    expect(GEMINI_MODEL_CATALOG.map((m) => m.displayName)).toEqual([
      "Gemma 4 26B",
      "Gemma 4 31B",
      "Gemini 3.5 Flash Lite",
      "Gemini 3.1 Flash Lite",
      "Gemini 3.8 Flash",
      "Gemini 3.6 Flash",
      "Gemini 3 Flash",
      "Gemini 4 Hydrogen",
      "Gemini Helium",
    ]);

    const prevGroq = env.GROQ_API_KEY;
    const prevGemini = env.GEMINI_API_KEY;
    env.GROQ_API_KEY = undefined;
    env.GEMINI_API_KEY = "test-key";

    const hits: string[] = [];
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input);
      hits.push(url);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      decisions: [
                        {
                          entityName: "large_batch_entity_0",
                          headline: "Scheduled for full erasure",
                          explanation: "Batch erasure verified via 250K-TPM tier.",
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    };

    try {
      const router = new ReasoningProvider({
        mode: "strict",
        fetchFn: fakeFetch,
      });

      // >2500 estimated tokens (>10,000 chars) must skip Gemma 4 26B/31B completely
      const largeEntities = Array.from({ length: 120 }, (_, i) => ({
        entityName: `large_batch_entity_${i}`,
        dataCategory: "USER_PROFILE",
        action: "ERASE" as const,
        legalHold: false,
      }));

      const res = await router.explainPolicyDecisionsBatch(largeEntities);
      const firstHit = res.get("large_batch_entity_0")?.meta;
      expect(firstHit?.usedLlm).toBe(true);
      expect(firstHit?.tier).toBe("large_gemini");
      expect(firstHit?.model).toBe("gemini-3.5-flash-lite");
      expect(firstHit?.gateReason).toContain("large_prompt_gate");
      expect(hits.some((u) => u.includes("gemma-4"))).toBe(false);
    } finally {
      env.GROQ_API_KEY = prevGroq;
      env.GEMINI_API_KEY = prevGemini;
    }
  });
});
