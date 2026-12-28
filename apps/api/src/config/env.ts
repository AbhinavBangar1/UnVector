import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: "../../.env" });
dotenv.config();

const EnvSchema = z.object({
  PORT: z.coerce.number().int().positive().default(4000),
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  CORS_ORIGIN: z.string().default("http://localhost:5173"),
  UNVECTOR_SUBJECT_PEPPER: z
    .string()
    .min(16)
    .default("dev-only-unvector-pepper-change-in-prod-32bytes"),
  UNVECTOR_PEPPER_VERSION: z.string().min(1).default("v1"),
  UNVECTOR_CREDENTIAL_KEY: z
    .string()
    .min(16)
    .default("dev-only-32-byte-credential-cipher-key"),
  UNVECTOR_ED25519_PRIVATE_KEY_PEM: z.string().optional(),
  UNVECTOR_ED25519_PUBLIC_KEY_PEM: z.string().optional(),
  UNVECTOR_SIGNING_KEY_ID: z.string().default("unvector-prod-key-v1"),
  UNVECTOR_API_KEY: z.string().min(8).default("uv_demo_live_key_2026"),
  UNVECTOR_WEBHOOK_SECRET: z
    .string()
    .min(8)
    .default("dev-only-unvector-webhook-secret-v1"),
  DATABASE_URL: z.string().optional(),
  SUPABASE_URL: z.string().optional(),
  VITE_SUPABASE_URL: z.string().optional(),
  SUPABASE_JWT_SECRET: z.string().optional(),
  REASONING_MODE: z.enum(["strict", "hybrid", "deterministic"]).default("hybrid"),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODELS: z.string().optional(),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODELS: z
    .string()
    .default("llama-3.1-8b-instant,llama-3.3-70b-versatile"),
});

export type AppEnv = z.infer<typeof EnvSchema>;
export const env: AppEnv = EnvSchema.parse(process.env);
