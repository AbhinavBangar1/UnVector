export type ModelTier = "small_gemma" | "large_gemini" | "groq";

export interface ModelConfigEntry {
  /** Logical display name matching Google AI Studio / provider console */
  displayName: string;
  /** Default REST API model slug (overridden dynamically if /v1beta/models resolves a matching displayName) */
  defaultModelId: string;
  /** Alternate aliases/prefixes to match against GET /v1beta/models name or displayName */
  aliases: string[];
  provider: "gemini" | "groq";
  tier: ModelTier;
  rpmLimit: number;
  tpmLimit: number;
  rpdLimit: number;
  /** Single-request token ceiling before the Token Gate routes straight to larger models */
  maxSingleRequestTokens: number;
  /** Safe 60-second TPM threshold (~85% of tpmLimit) to leave headroom before hitting 429 */
  safeTpmBudget: number;
  supportsJsonMime: boolean;
}

/** Token threshold at which single requests bypass the 16K-TPM Gemma tier for 250K-TPM models */
export const SMALL_MODEL_TOKEN_GATE = 2_500;

export const GEMINI_MODEL_CATALOG: ModelConfigEntry[] = [
  // --- Small / High-RPD Tier (30 RPM · 16K TPM · 14.4K RPD) ---
  {
    displayName: "Gemma 4 26B",
    defaultModelId: "gemma-4-26b-a4b-it",
    aliases: ["gemma-4-26b-a4b-it", "gemma-4-26b-a4b", "gemma 4 26b"],
    provider: "gemini",
    tier: "small_gemma",
    rpmLimit: 30,
    tpmLimit: 16_000,
    rpdLimit: 14_400,
    maxSingleRequestTokens: SMALL_MODEL_TOKEN_GATE,
    safeTpmBudget: 13_500,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemma 4 31B",
    defaultModelId: "gemma-4-31b-it",
    aliases: ["gemma-4-31b-it", "gemma-4-31b", "gemma 4 31b"],
    provider: "gemini",
    tier: "small_gemma",
    rpmLimit: 30,
    tpmLimit: 16_000,
    rpdLimit: 14_400,
    maxSingleRequestTokens: SMALL_MODEL_TOKEN_GATE,
    safeTpmBudget: 13_500,
    supportsJsonMime: true,
  },

  // --- Large / High-TPM Tier (250K TPM, ordered highest RPD -> lowest RPD) ---
  {
    displayName: "Gemini 3.5 Flash Lite",
    defaultModelId: "gemini-3.5-flash-lite",
    aliases: ["gemini-3.5-flash-lite", "gemini 3.5 flash lite"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 15,
    tpmLimit: 250_000,
    rpdLimit: 500,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemini 3.1 Flash Lite",
    defaultModelId: "gemini-3.1-flash-lite",
    aliases: ["gemini-3.1-flash-lite", "gemini 3.1 flash lite"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 15,
    tpmLimit: 250_000,
    rpdLimit: 500,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemini 3.8 Flash",
    defaultModelId: "gemini-3.8-flash",
    aliases: ["gemini-3.8-flash", "gemini 3.8 flash"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemini 3.6 Flash",
    defaultModelId: "gemini-3.6-flash",
    aliases: ["gemini-3.6-flash", "gemini 3.6 flash"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemini 3 Flash",
    defaultModelId: "gemini-3-flash-preview",
    aliases: ["gemini-3-flash", "gemini-3-flash-preview", "gemini 3 flash"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemini 4 Hydrogen",
    defaultModelId: "gemini-4-hydrogen",
    aliases: ["gemini-4-hydrogen", "gemini 4 hydrogen", "hydrogen"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
  {
    displayName: "Gemini Helium",
    defaultModelId: "gemini-helium",
    aliases: ["gemini-helium", "gemini helium", "helium"],
    provider: "gemini",
    tier: "large_gemini",
    rpmLimit: 5,
    tpmLimit: 250_000,
    rpdLimit: 20,
    maxSingleRequestTokens: 200_000,
    safeTpmBudget: 220_000,
    supportsJsonMime: true,
  },
];

export const GROQ_MODEL_CATALOG: ModelConfigEntry[] = [
  {
    displayName: "Llama 3.1 8B Instant",
    defaultModelId: "llama-3.1-8b-instant",
    aliases: ["llama-3.1-8b-instant"],
    provider: "groq",
    tier: "groq",
    rpmLimit: 30,
    tpmLimit: 6_000,
    rpdLimit: 14_400,
    maxSingleRequestTokens: 3_500,
    safeTpmBudget: 5_200,
    supportsJsonMime: true,
  },
  {
    displayName: "Llama 3.3 70B Versatile",
    defaultModelId: "llama-3.3-70b-versatile",
    aliases: ["llama-3.3-70b-versatile"],
    provider: "groq",
    tier: "groq",
    rpmLimit: 30,
    tpmLimit: 12_000,
    rpdLimit: 14_400,
    maxSingleRequestTokens: 8_000,
    safeTpmBudget: 10_500,
    supportsJsonMime: true,
  },
];

export function estimateRequestTokens(
  promptText: string,
  expectedOutputTokens = 250
): number {
  return Math.ceil(promptText.length / 4) + expectedOutputTokens;
}

export function normalizeModelSlug(value: string): string {
  return value.toLowerCase().replace(/^models\//, "").replace(/[^a-z0-9]+/g, " ").trim();
}
