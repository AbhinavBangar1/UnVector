import type { PolicyAction } from "@unvector/shared";
import { z } from "zod";
import { env } from "../config/env.js";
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

const DiagnosticAdviceSchema = z.object({
  rootCause: z.string(),
  recommendedAction: z.string(),
});

export type ColumnClassification = z.infer<typeof ColumnClassificationSchema>;
export type PolicyExplanation = z.infer<typeof PolicyExplanationSchema>;
export type DiagnosticAdvice = z.infer<typeof DiagnosticAdviceSchema>;

async function callJsonLlm<T>(
  prompt: string,
  schema: z.ZodType<T>
): Promise<T | null> {
  if (env.REASONING_MODE === "deterministic") return null;

  const safePrompt = redactPiiText(prompt).slice(0, 3200);

  // 1. Prefer Groq if configured (fast Llama 3 JSON output)
  if (env.GROQ_API_KEY) {
    try {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.GROQ_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          model: "llama-3.1-8b-instant",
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
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const raw = data.choices?.[0]?.message?.content;
        if (raw) return schema.parse(JSON.parse(raw));
      }
    } catch {
      // Fall through cleanly to Gemini or deterministic fallback
    }
  }

  // 2. Try Gemini free tier if configured
  if (env.GEMINI_API_KEY) {
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(env.GEMINI_API_KEY)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: safePrompt }] }],
            generationConfig: {
              temperature: 0,
              responseMimeType: "application/json",
            },
          }),
        }
      );
      if (res.ok) {
        const data = (await res.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const raw = data.candidates?.[0]?.content?.parts?.[0]?.text;
        if (raw) return schema.parse(JSON.parse(raw));
      }
    } catch {
      // Fall back to deterministic rule engine
    }
  }

  return null;
}

/**
 * Pluggable AI Reasoning Layer with strict zero-PII prompt scrubbing
 * and automatic deterministic fallback when LLM keys are unset or rate-limited.
 */
export class ReasoningProvider {
  async classifyUnknownSchemaField(
    entityName: string,
    fieldName: string
  ): Promise<ColumnClassification> {
    const llm = await callJsonLlm(
      `Classify schema column '${fieldName}' on entity '${entityName}' into one GDPR deletion category (USER_PROFILE, SECONDARY_IDENTIFIER, SEARCH_INDEX_ENTRY, SUPPORT_MESSAGE, SUPPORT_ATTACHMENT, ANALYTICS_PROFILE, EMAIL_DELIVERY_LOG, SECURITY_AUDIT_LOG, LEGAL_HOLD_RECORD). Return JSON: {"dataCategory": string, "confidence": number, "rationale": string}`,
      ColumnClassificationSchema
    );
    if (llm) return llm;

    const lower = `${entityName}.${fieldName}`.toLowerCase();
    if (lower.includes("vector") || lower.includes("embed") || lower.includes("chunk")) {
      return {
        dataCategory: "SEARCH_INDEX_ENTRY",
        confidence: 0.92,
        rationale: "Mapped vector/embedding schema field to searchable index entry.",
      };
    }
    if (lower.includes("invoice") || lower.includes("order") || lower.includes("tax")) {
      return {
        dataCategory: "SECURITY_AUDIT_LOG",
        confidence: 0.9,
        rationale: "Mapped billing/invoice metadata to statutory retention category.",
      };
    }
    if (lower.includes("attach") || lower.includes("file") || lower.includes("s3")) {
      return {
        dataCategory: "SUPPORT_ATTACHMENT",
        confidence: 0.88,
        rationale: "Mapped unstructured attachment key to support attachment purge.",
      };
    }
    return {
      dataCategory: "USER_PROFILE",
      confidence: 0.8,
      rationale: "Defaulted user-scoped field to standard erasure category.",
    };
  }

  async explainPolicyDecision(params: {
    entityName: string;
    dataCategory: string;
    action: PolicyAction;
    legalHold: boolean;
  }): Promise<PolicyExplanation> {
    const llm = await callJsonLlm(
      `Summarize why entity '${params.entityName}' (${params.dataCategory}, legalHold=${params.legalHold}) received action '${params.action}' for a DPO review screen. Return JSON: {"headline": string, "explanation": string}`,
      PolicyExplanationSchema
    );
    if (llm) return llm;

    if (params.action === "HOLD_BLOCKED") {
      return {
        headline: "Paused under active hold",
        explanation: `${params.entityName} is protected by an active dispute or legal hold and requires operator sign-off before mutation.`,
      };
    }
    if (params.action === "ANONYMIZE_RETAIN") {
      return {
        headline: "Anonymize and retain for compliance",
        explanation: `${params.entityName} (${params.dataCategory}) strips personal identifiers while preserving non-PII financial/audit records.`,
      };
    }
    return {
      headline: "Scheduled for full erasure",
      explanation: `${params.entityName} (${params.dataCategory}) will be permanently removed and verified empty.`,
    };
  }

  async summarizeFailureForOperator(params: {
    storeType: string;
    entityName: string;
    failureCode: string;
    diagnosticSummary: string;
  }): Promise<DiagnosticAdvice> {
    const llm = await callJsonLlm(
      `Given failure '${params.failureCode}' on ${params.storeType}.${params.entityName} (${params.diagnosticSummary}), suggest rootCause and recommendedAction in JSON: {"rootCause": string, "recommendedAction": string}`,
      DiagnosticAdviceSchema
    );
    if (llm) return llm;

    if (params.failureCode === "STALE_VECTOR_RESIDUAL") {
      return {
        rootCause:
          "An uncompacted replica or untagged embedding chunk survived the primary vector delete request.",
        recommendedAction:
          "Run Retry Purge to force ID-level vector deletion and re-run the cosine similarity probe.",
      };
    }
    if (params.failureCode === "POSTHOG_ASYNC_PENDING") {
      return {
        rootCause:
          "Analytics provider accepted deletion asynchronously (HTTP 202) and background worker has not finished yet.",
        recommendedAction:
          "Re-poll verification status in a few seconds until the person profile returns absent.",
      };
    }
    return {
      rootCause: redactPiiText(params.diagnosticSummary),
      recommendedAction:
        "Inspect connector health in Integrations and click Retry Purge once healthy.",
    };
  }
}
