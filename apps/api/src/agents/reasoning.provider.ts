import type { PolicyAction } from "@unvector/shared";
import { z } from "zod";
import { env } from "../config/env.js";
import {
  estimateRequestTokens,
  GEMINI_MODEL_CATALOG,
  GROQ_MODEL_CATALOG,
  normalizeModelSlug,
  SMALL_MODEL_TOKEN_GATE,
  type ModelConfigEntry,
  type ModelTier,
} from "../config/models.config.js";
import { redactPiiText } from "../lib/logger.js";

const ColumnClassificationSchema = z.object({
  dataCategory: z.string(),
  confidence: z.number().min(0).max(1),
  rationale: z.string(),
});

const PolicyExplanationSchema = z.object({
  headline: z.string(),
  explanation: z.string(),
});

const BatchPolicyExplanationSchema = z.object({
  decisions: z.array(
    z.object({
      entityName: z.string(),
      headline: z.string(),
      explanation: z.string(),
    })
  ),
});

const DiagnosticAdviceSchema = z.object({
  rootCause: z.string(),
  recommendedAction: z.string(),
});

export type ReasoningMode = "strict" | "hybrid" | "deterministic";

export interface LlmProvenance {
  usedLlm: boolean;
  provider: "groq" | "gemini" | "deterministic";
  model: string;
  displayName?: string;
  tier?: ModelTier | "deterministic";
  estimatedTokens?: number;
  gateReason?: string;
  latencyMs: number;
  failoverAttempts?: number;
}

export type ColumnClassification = z.infer<typeof ColumnClassificationSchema> & {
  meta?: LlmProvenance;
};
export type PolicyExplanation = z.infer<typeof PolicyExplanationSchema> & {
  meta?: LlmProvenance;
};
export type DiagnosticAdvice = z.infer<typeof DiagnosticAdviceSchema> & {
  meta?: LlmProvenance;
};

export type FetchLike = typeof fetch;

interface LlmCallSuccess<T> {
  value: T;
  meta: LlmProvenance;
}

interface CooldownEntry {
  untilMs: number;
  strikes: number;
  reason: string;
}

interface ResolvedModelCandidate {
  entry: ModelConfigEntry;
  modelId: string;
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced?.[1]) return fenced[1].trim();
  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    return trimmed.slice(firstBrace, lastBrace + 1);
  }
  return trimmed;
}

function parseRetryAfterMs(headerVal: string | null, strikes: number): number {
  if (headerVal) {
    const sec = Number(headerVal);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(sec * 1000, 120_000);
    }
  }
  return Math.min(15_000 * Math.pow(2, Math.max(0, strikes - 1)), 120_000);
}

/**
 * Pluggable AI Reasoning Layer with zero-PII prompt scrubbing,
 * token-aware small/large model gating, and per-model cooldown backoff.
 */
export class ReasoningProvider {
  private readonly mode?: ReasoningMode;
  private readonly fetchFn: FetchLike;
  private readonly nowFn: () => number;
  private readonly cooldowns = new Map<string, CooldownEntry>();
  private readonly tokenWindow = new Map<string, Array<{ ts: number; tokens: number }>>();
  private readonly customGeminiModels?: string[];
  private resolvedGeminiCatalog: ResolvedModelCandidate[] | null = null;
  private discoveryAttempted = false;

  constructor(
    options: {
      mode?: ReasoningMode;
      fetchFn?: FetchLike;
      nowFn?: () => number;
      geminiModels?: string[];
    } = {}
  ) {
    this.mode = options.mode;
    this.fetchFn = options.fetchFn ?? fetch;
    this.nowFn = options.nowFn ?? Date.now;
    this.customGeminiModels = options.geminiModels;
  }

  public getCooldownSnapshot(): Record<string, CooldownEntry> {
    return Object.fromEntries(this.cooldowns.entries());
  }

  public getRecentTpmUsage(modelKey: string): number {
    const cutoff = this.nowFn() - 60_000;
    const entries = (this.tokenWindow.get(modelKey) ?? []).filter((e) => e.ts >= cutoff);
    this.tokenWindow.set(modelKey, entries);
    return entries.reduce((sum, e) => sum + e.tokens, 0);
  }

  private recordTokensUsed(modelKey: string, tokens: number): void {
    const cutoff = this.nowFn() - 60_000;
    const entries = (this.tokenWindow.get(modelKey) ?? []).filter((e) => e.ts >= cutoff);
    entries.push({ ts: this.nowFn(), tokens });
    this.tokenWindow.set(modelKey, entries);
  }

  private isOnCooldown(key: string): boolean {
    const entry = this.cooldowns.get(key);
    if (!entry) return false;
    if (this.nowFn() >= entry.untilMs) {
      this.cooldowns.delete(key);
      return false;
    }
    return true;
  }

  private markCooldown(key: string, durationMs: number, reason: string): void {
    const prev = this.cooldowns.get(key);
    const strikes = (prev?.strikes ?? 0) + 1;
    this.cooldowns.set(key, {
      untilMs: this.nowFn() + durationMs,
      strikes,
      reason,
    });
  }

  private matchCatalogEntry(modelIdOrName: string): ModelConfigEntry {
    const norm = normalizeModelSlug(modelIdOrName);
    const match = GEMINI_MODEL_CATALOG.find((entry) =>
      entry.aliases.some((alias) => norm.includes(normalizeModelSlug(alias)))
    );
    if (match) return match;

    // Unknown custom override defaults cleanly to large_gemini if flash/pro else small_gemma
    const isGemma = norm.includes("gemma");
    return {
      displayName: modelIdOrName,
      defaultModelId: modelIdOrName,
      aliases: [modelIdOrName],
      provider: "gemini",
      tier: isGemma ? "small_gemma" : "large_gemini",
      rpmLimit: isGemma ? 30 : 5,
      tpmLimit: isGemma ? 16_000 : 250_000,
      rpdLimit: isGemma ? 14_400 : 20,
      maxSingleRequestTokens: isGemma ? SMALL_MODEL_TOKEN_GATE : 200_000,
      safeTpmBudget: isGemma ? 13_500 : 220_000,
      supportsJsonMime: true,
    };
  }

  private async resolveGeminiCatalog(): Promise<ResolvedModelCandidate[]> {
    if (this.customGeminiModels && this.customGeminiModels.length > 0) {
      return this.customGeminiModels.map((id) => ({
        entry: this.matchCatalogEntry(id),
        modelId: id,
      }));
    }

    if (env.GEMINI_MODELS && env.GEMINI_MODELS.trim().length > 0) {
      return env.GEMINI_MODELS.split(",")
        .map((m) => m.trim())
        .filter(Boolean)
        .map((id) => ({
          entry: this.matchCatalogEntry(id),
          modelId: id,
        }));
    }

    if (this.resolvedGeminiCatalog) {
      return this.resolvedGeminiCatalog;
    }

    // Attempt once to match displayName/name from /v1beta/models so preview slugs resolve cleanly
    if (!this.discoveryAttempted && env.GEMINI_API_KEY) {
      this.discoveryAttempted = true;
      try {
        const res = await this.fetchFn(
          `https://generativelanguage.googleapis.com/v1beta/models?pageSize=200&key=${encodeURIComponent(env.GEMINI_API_KEY)}`
        );
        if (res.ok) {
          const data = (await res.json()) as {
            models?: Array<{
              name?: string;
              displayName?: string;
              supportedGenerationMethods?: string[];
            }>;
          };
          const liveModels = (data.models ?? [])
            .filter(
              (m) =>
                m.name &&
                (!m.supportedGenerationMethods ||
                  m.supportedGenerationMethods.includes("generateContent"))
            )
            .map((m) => ({
              id: (m.name ?? "").replace(/^models\//, ""),
              normId: normalizeModelSlug(m.name ?? ""),
              normDisplay: normalizeModelSlug(m.displayName ?? ""),
            }));

          if (liveModels.length > 0) {
            const matched: ResolvedModelCandidate[] = [];
            for (const entry of GEMINI_MODEL_CATALOG) {
              const found = liveModels.find((lm) =>
                entry.aliases.some((alias) => {
                  const na = normalizeModelSlug(alias);
                  return lm.normId.includes(na) || lm.normDisplay.includes(na);
                })
              );
              if (found) {
                matched.push({ entry, modelId: found.id });
              }
            }
            if (matched.length > 0) {
              this.resolvedGeminiCatalog = matched;
              return matched;
            }
          }
        }
      } catch {
        // Fall through cleanly to static catalog slugs
      }
    }

    return GEMINI_MODEL_CATALOG.map((entry) => ({
      entry,
      modelId: entry.defaultModelId,
    }));
  }

  /**
   * Token-aware Routing Gate:
   * - Prompts <= maxSingleRequestTokens & within safe 16K TPM window route to Gemma (14.4K RPD).
   * - Larger prompts or saturated TPM windows bypass small models straight to 250K-TPM Gemini models.
   */
  public selectCandidatesForTokens<T extends { entry: ModelConfigEntry; modelId: string }>(
    candidates: T[],
    estimatedTokens: number
  ): Array<T & { gateReason: string }> {
    const eligibleSmall: Array<T & { gateReason: string }> = [];
    const eligibleLarge: Array<T & { gateReason: string }> = [];

    for (const c of candidates) {
      const key = `${c.entry.provider}:${c.modelId}`;
      if (this.isOnCooldown(key)) continue;

      const recentTpm = this.getRecentTpmUsage(key);
      if (estimatedTokens > c.entry.maxSingleRequestTokens) continue;
      if (recentTpm + estimatedTokens > c.entry.safeTpmBudget) continue;

      if (c.entry.tier === "small_gemma") {
        eligibleSmall.push({
          ...c,
          gateReason: `within_small_gate (${estimatedTokens} <= ${c.entry.maxSingleRequestTokens} tok; ${recentTpm}/${c.entry.safeTpmBudget} tpm)`,
        });
      } else {
        eligibleLarge.push({
          ...c,
          gateReason:
            estimatedTokens > SMALL_MODEL_TOKEN_GATE
              ? `large_prompt_gate (${estimatedTokens} > ${SMALL_MODEL_TOKEN_GATE} tok)`
              : `large_tier_overflow (${estimatedTokens} tok)`,
        });
      }
    }

    // Within small gate -> prefer Gemma first, then fallback to Large tier.
    // Above small gate or Gemma TPM full -> eligibleSmall is empty so Large tier runs immediately!
    return [...eligibleSmall, ...eligibleLarge];
  }

  private async callGroqModel<T>(
    candidate: ModelConfigEntry,
    safePrompt: string,
    estimatedTokens: number,
    schema: z.ZodType<T>
  ): Promise<{ ok: true; value: T; latencyMs: number } | { ok: false; err: string }> {
    const start = this.nowFn();
    const key = `groq:${candidate.defaultModelId}`;
    try {
      const res = await this.fetchFn("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: candidate.defaultModelId,
          temperature: 0,
          response_format: { type: "json_object" },
          messages: [
            {
              role: "system",
              content:
                "You are UnVector compliance metadata analyzer. Output strict JSON only. Never echo PII.",
            },
            { role: "user", content: safePrompt },
          ],
        }),
      });
      if (!res.ok) {
        const strikes = (this.cooldowns.get(key)?.strikes ?? 0) + 1;
        const waitMs =
          res.status === 429
            ? parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null, strikes)
            : res.status === 404 || res.status === 403
              ? 600_000
              : 30_000;
        this.markCooldown(key, waitMs, `HTTP ${res.status}`);
        return { ok: false, err: `${key} HTTP ${res.status}` };
      }
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const raw = data.choices?.[0]?.message?.content;
      if (!raw) {
        return { ok: false, err: `${key} empty payload` };
      }
      const parsed = schema.parse(JSON.parse(extractJsonText(raw)));
      this.recordTokensUsed(key, estimatedTokens);
      return { ok: true, value: parsed, latencyMs: this.nowFn() - start };
    } catch (err) {
      return {
        ok: false,
        err: `${key}: ${err instanceof Error ? err.message : "unknown"}`,
      };
    }
  }

  private async callGeminiModel<T>(
    modelId: string,
    safePrompt: string,
    estimatedTokens: number,
    schema: z.ZodType<T>
  ): Promise<{ ok: true; value: T; latencyMs: number } | { ok: false; err: string }> {
    const start = this.nowFn();
    const key = `gemini:${modelId}`;
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY ?? "")}`;

    const sendGenerate = async (withJsonMime: boolean) => {
      const generationConfig: Record<string, unknown> = { temperature: 0 };
      if (withJsonMime) {
        generationConfig.responseMimeType = "application/json";
      }
      const promptText = withJsonMime
        ? safePrompt
        : `${safePrompt}\n\nIMPORTANT: Return ONLY a raw valid JSON object with no markdown or commentary.`;

      return this.fetchFn(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: promptText }] }],
          generationConfig,
        }),
      });
    };

    try {
      let res = await sendGenerate(!modelId.toLowerCase().startsWith("gemma-3"));
      if (res.status === 400) {
        res = await sendGenerate(false);
      }

      if (!res.ok) {
        const strikes = (this.cooldowns.get(key)?.strikes ?? 0) + 1;
        const waitMs =
          res.status === 429
            ? parseRetryAfterMs(res.headers?.get?.("retry-after") ?? null, strikes)
            : res.status === 404 || res.status === 403
              ? 600_000
              : 30_000;
        this.markCooldown(key, waitMs, `HTTP ${res.status}`);
        return { ok: false, err: `${key} HTTP ${res.status}` };
      }

      const data = (await res.json()) as {
        candidates?: Array<{
          content?: { parts?: Array<{ text?: string }> };
        }>;
      };
      const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
      if (!raw) {
        return { ok: false, err: `${key} empty payload` };
      }

      const parsed = schema.parse(JSON.parse(extractJsonText(raw)));
      this.recordTokensUsed(key, estimatedTokens);
      return { ok: true, value: parsed, latencyMs: this.nowFn() - start };
    } catch (err) {
      this.markCooldown(key, 15_000, "parse_or_network_error");
      return {
        ok: false,
        err: `${key}: ${err instanceof Error ? err.message : "unknown"}`,
      };
    }
  }

  private async callJsonLlm<T>(
    prompt: string,
    schema: z.ZodType<T>
  ): Promise<LlmCallSuccess<T> | null> {
    const mode =
      this.mode ??
      (process.env.VITEST ? "deterministic" : env.REASONING_MODE);
    if (mode === "deterministic") return null;

    // Preserve large prompts up to 24K chars so Token Gate can route >2500-token batches cleanly
    const safePrompt = redactPiiText(prompt).slice(0, 24_000);
    const estimatedTokens = estimateRequestTokens(safePrompt);
    const errors: string[] = [];
    let attempts = 0;

    // 1. Gemini & Gemma Token-Gated Cascade (routes small prompts -> Gemma, large/saturated -> 250K Flash/Hydrogen/Helium)
    if (env.GEMINI_API_KEY) {
      const catalog = await this.resolveGeminiCatalog();
      const gatedQueue = this.selectCandidatesForTokens(catalog, estimatedTokens);

      for (const candidate of gatedQueue) {
        attempts += 1;
        const res = await this.callGeminiModel(
          candidate.modelId,
          safePrompt,
          estimatedTokens,
          schema
        );
        if (res.ok) {
          return {
            value: res.value,
            meta: {
              usedLlm: true,
              provider: "gemini",
              model: candidate.modelId,
              displayName: candidate.entry.displayName,
              tier: candidate.entry.tier,
              estimatedTokens,
              gateReason: candidate.gateReason,
              latencyMs: res.latencyMs,
              failoverAttempts: attempts - 1,
            },
          };
        }
        errors.push(res.err);
      }
    }

    // 2. Groq Fallback Cascade if configured
    if (env.GROQ_API_KEY) {
      const groqIds = env.GROQ_MODELS.split(",")
        .map((m) => m.trim())
        .filter(Boolean);
      const groqCandidates = groqIds.map((id) => {
        const found = GROQ_MODEL_CATALOG.find((g) => g.defaultModelId === id) ?? {
          displayName: id,
          defaultModelId: id,
          aliases: [id],
          provider: "groq" as const,
          tier: "groq" as const,
          rpmLimit: 30,
          tpmLimit: 6_000,
          rpdLimit: 14_400,
          maxSingleRequestTokens: 5_000,
          safeTpmBudget: 5_200,
          supportsJsonMime: true,
        };
        return { entry: found, modelId: id };
      });

      const gatedGroq = this.selectCandidatesForTokens(groqCandidates, estimatedTokens);
      for (const candidate of gatedGroq) {
        attempts += 1;
        const res = await this.callGroqModel(
          candidate.entry,
          safePrompt,
          estimatedTokens,
          schema
        );
        if (res.ok) {
          return {
            value: res.value,
            meta: {
              usedLlm: true,
              provider: "groq",
              model: candidate.modelId,
              displayName: candidate.entry.displayName,
              tier: "groq",
              estimatedTokens,
              gateReason: candidate.gateReason,
              latencyMs: res.latencyMs,
              failoverAttempts: attempts - 1,
            },
          };
        }
        errors.push(res.err);
      }
    }

    if (mode === "strict") {
      const reason =
        errors.length > 0
          ? errors.join("; ")
          : "Neither GEMINI_API_KEY nor GROQ_API_KEY is configured (or all eligible models in cooldown/over TPM)";
      throw new Error(`Strict LLM reasoning failed (${reason})`);
    }

    return null;
  }

  async classifyUnknownSchemaField(
    entityName: string,
    fieldName: string
  ): Promise<ColumnClassification> {
    const llm = await this.callJsonLlm(
      `Classify schema column '${fieldName}' on entity '${entityName}' into one GDPR deletion category (USER_PROFILE, SECONDARY_IDENTIFIER, SEARCH_INDEX_ENTRY, SUPPORT_MESSAGE, SUPPORT_ATTACHMENT, ANALYTICS_PROFILE, EMAIL_DELIVERY_LOG, SECURITY_AUDIT_LOG, LEGAL_HOLD_RECORD). Return JSON: {"dataCategory": string, "confidence": number, "rationale": string}`,
      ColumnClassificationSchema
    );
    if (llm) return { ...llm.value, meta: llm.meta };

    const detMeta: LlmProvenance = {
      usedLlm: false,
      provider: "deterministic",
      model: "rule-heuristic-v1",
      tier: "deterministic",
      latencyMs: 0,
    };

    const lower = `${entityName}.${fieldName}`.toLowerCase();
    if (lower.includes("vector") || lower.includes("embed") || lower.includes("chunk")) {
      return {
        dataCategory: "SEARCH_INDEX_ENTRY",
        confidence: 0.92,
        rationale: "Mapped vector/embedding schema field to searchable index entry.",
        meta: detMeta,
      };
    }
    if (lower.includes("invoice") || lower.includes("order") || lower.includes("tax")) {
      return {
        dataCategory: "SECURITY_AUDIT_LOG",
        confidence: 0.9,
        rationale: "Mapped billing/invoice metadata to statutory retention category.",
        meta: detMeta,
      };
    }
    if (lower.includes("attach") || lower.includes("file") || lower.includes("s3")) {
      return {
        dataCategory: "SUPPORT_ATTACHMENT",
        confidence: 0.88,
        rationale: "Mapped unstructured attachment key to support attachment purge.",
        meta: detMeta,
      };
    }
    return {
      dataCategory: "USER_PROFILE",
      confidence: 0.8,
      rationale: "Defaulted user-scoped field to standard erasure category.",
      meta: detMeta,
    };
  }

  private deterministicPolicyExplanation(params: {
    entityName: string;
    dataCategory: string;
    action: PolicyAction;
    legalHold: boolean;
  }): PolicyExplanation {
    const detMeta: LlmProvenance = {
      usedLlm: false,
      provider: "deterministic",
      model: "rule-heuristic-v1",
      tier: "deterministic",
      latencyMs: 0,
    };

    if (params.action === "HOLD_BLOCKED") {
      return {
        headline: "Paused under active hold",
        explanation: `${params.entityName} is protected by an active dispute or legal hold and requires operator sign-off before mutation.`,
        meta: detMeta,
      };
    }
    if (params.action === "ANONYMIZE_RETAIN") {
      return {
        headline: "Anonymize and retain for compliance",
        explanation: `${params.entityName} (${params.dataCategory}) strips personal identifiers while preserving non-PII financial/audit records.`,
        meta: detMeta,
      };
    }
    return {
      headline: "Scheduled for full erasure",
      explanation: `${params.entityName} (${params.dataCategory}) will be permanently removed and verified empty.`,
      meta: detMeta,
    };
  }

  async explainPolicyDecision(params: {
    entityName: string;
    dataCategory: string;
    action: PolicyAction;
    legalHold: boolean;
  }): Promise<PolicyExplanation> {
    const llm = await this.callJsonLlm(
      `Summarize why entity '${params.entityName}' (${params.dataCategory}, legalHold=${params.legalHold}) received action '${params.action}' for a DPO review screen. Return JSON: {"headline": string, "explanation": string}`,
      PolicyExplanationSchema
    );
    if (llm) return { ...llm.value, meta: llm.meta };
    return this.deterministicPolicyExplanation(params);
  }

  async explainPolicyDecisionsBatch(
    items: Array<{
      entityName: string;
      dataCategory: string;
      action: PolicyAction;
      legalHold: boolean;
    }>
  ): Promise<Map<string, PolicyExplanation>> {
    const resultMap = new Map<string, PolicyExplanation>();
    if (items.length === 0) return resultMap;

    const llm = await this.callJsonLlm(
      `For each entity below, write a concise DPO headline (3-6 words) and 1-sentence compliance explanation why it received its action. Entities JSON: ${JSON.stringify(items)}. Return JSON: {"decisions": [{"entityName": string, "headline": string, "explanation": string}]}`,
      BatchPolicyExplanationSchema
    );

    if (llm) {
      for (const dec of llm.value.decisions) {
        resultMap.set(dec.entityName, {
          headline: dec.headline,
          explanation: dec.explanation,
          meta: llm.meta,
        });
      }
    }

    for (const item of items) {
      if (!resultMap.has(item.entityName)) {
        resultMap.set(item.entityName, this.deterministicPolicyExplanation(item));
      }
    }
    return resultMap;
  }

  async summarizeFailureForOperator(params: {
    storeType: string;
    entityName: string;
    failureCode: string;
    diagnosticSummary: string;
  }): Promise<DiagnosticAdvice> {
    const llm = await this.callJsonLlm(
      `Given failure '${params.failureCode}' on ${params.storeType}.${params.entityName} (${params.diagnosticSummary}), suggest rootCause and recommendedAction in JSON: {"rootCause": string, "recommendedAction": string}`,
      DiagnosticAdviceSchema
    );
    if (llm) return { ...llm.value, meta: llm.meta };

    const detMeta: LlmProvenance = {
      usedLlm: false,
      provider: "deterministic",
      model: "rule-heuristic-v1",
      tier: "deterministic",
      latencyMs: 0,
    };

    if (params.failureCode === "STALE_VECTOR_RESIDUAL") {
      return {
        rootCause:
          "An uncompacted replica or untagged embedding chunk survived the primary vector delete request.",
        recommendedAction:
          "Run Retry Purge to force ID-level vector deletion and re-run the cosine similarity probe.",
        meta: detMeta,
      };
    }
    if (params.failureCode === "POSTHOG_ASYNC_PENDING") {
      return {
        rootCause:
          "Analytics provider accepted deletion asynchronously (HTTP 202) and background worker has not finished yet.",
        recommendedAction:
          "Re-poll verification status in a few seconds until the person profile returns absent.",
        meta: detMeta,
      };
    }
    return {
      rootCause: redactPiiText(params.diagnosticSummary),
      recommendedAction:
        "Inspect connector health in Integrations and click Retry Purge once healthy.",
      meta: detMeta,
    };
  }
}
