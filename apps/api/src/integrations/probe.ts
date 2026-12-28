import { HeadBucketCommand, S3Client } from "@aws-sdk/client-s3";
import { Index } from "@upstash/vector";
import type { ConnectorType } from "@unvector/shared";
import { Pool } from "pg";
import { redactPiiText } from "../lib/logger.js";

export interface ProbeInput {
  connectorType: ConnectorType;
  endpoint?: string | null;
  credentials: Record<string, string>;
  metadata?: Record<string, unknown>;
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  detail: string;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 6000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Executes a non-destructive read-only connectivity probe against
 * any of UnVector's 7 supported connectors or a custom webhook.
 */
export async function probeConnector(input: ProbeInput): Promise<ProbeResult> {
  const start = Date.now();

  try {
    switch (input.connectorType) {
      case "POSTGRES": {
        const connectionString =
          input.credentials.connectionString ??
          input.credentials.apiKey ??
          input.endpoint ??
          "";
        if (!connectionString) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing PostgreSQL connectionString",
          };
        }
        const tempPool = new Pool({
          connectionString,
          max: 1,
          connectionTimeoutMillis: 5000,
          ssl: connectionString.includes("supabase")
            ? { rejectUnauthorized: false }
            : undefined,
        });
        try {
          await tempPool.query("SELECT 1");
          return {
            ok: true,
            latencyMs: Date.now() - start,
            detail: "PostgreSQL SELECT 1 succeeded",
          };
        } finally {
          await tempPool.end();
        }
      }

      case "UPSTASH_VECTOR": {
        const url = input.endpoint ?? input.credentials.url ?? "";
        const token = input.credentials.token ?? input.credentials.apiKey ?? "";
        if (!url || !token) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing Upstash Vector URL or token",
          };
        }
        const index = new Index({ url, token });
        const info = await index.info();
        return {
          ok: true,
          latencyMs: Date.now() - start,
          detail: `Upstash index online (${info.vectorCount} vectors, dim ${info.dimension})`,
        };
      }

      case "HUBSPOT_CRM": {
        const token =
          input.credentials.accessToken ??
          input.credentials.token ??
          input.credentials.apiKey ??
          "";
        if (!token) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing HubSpot accessToken",
          };
        }
        const base = (input.endpoint || "https://api.hubapi.com").replace(/\/$/, "");
        const res = await fetchWithTimeout(
          `${base}/crm/v3/objects/contacts?limit=1`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        return {
          ok: res.ok,
          latencyMs: Date.now() - start,
          detail: res.ok
            ? "HubSpot CRM v3 contacts API reachable"
            : `HubSpot responded HTTP ${res.status}`,
        };
      }

      case "R2_LOGS":
      case "AWS_S3": {
        const bucket =
          input.credentials.bucket ??
          String(input.metadata?.bucket ?? "");
        const accessKeyId = input.credentials.accessKeyId ?? "";
        const secretAccessKey = input.credentials.secretAccessKey ?? "";
        const region = input.credentials.region ?? "auto";
        if (!bucket || !accessKeyId || !secretAccessKey) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing S3/R2 bucket or access credentials",
          };
        }
        const client = new S3Client({
          region,
          endpoint: input.endpoint ?? undefined,
          credentials: { accessKeyId, secretAccessKey },
          forcePathStyle: Boolean(input.endpoint),
        });
        await client.send(new HeadBucketCommand({ Bucket: bucket }));
        return {
          ok: true,
          latencyMs: Date.now() - start,
          detail: `Object bucket '${bucket}' reachable`,
        };
      }

      case "SUPABASE_STORAGE": {
        const bucket =
          input.credentials.bucket ??
          String(input.metadata?.bucket ?? "unvector-attachments");
        if (input.credentials.accessKeyId && input.credentials.secretAccessKey) {
          const client = new S3Client({
            region: input.credentials.region ?? "auto",
            endpoint: input.endpoint ?? undefined,
            credentials: {
              accessKeyId: input.credentials.accessKeyId,
              secretAccessKey: input.credentials.secretAccessKey,
            },
            forcePathStyle: Boolean(input.endpoint),
          });
          await client.send(new HeadBucketCommand({ Bucket: bucket }));
          return {
            ok: true,
            latencyMs: Date.now() - start,
            detail: `Supabase Storage S3 bucket '${bucket}' reachable`,
          };
        }
        const supabaseUrl = (
          input.endpoint ||
          input.credentials.supabaseUrl ||
          ""
        ).replace(/\/$/, "");
        const serviceRoleKey =
          input.credentials.serviceRoleKey ?? input.credentials.apiKey ?? "";
        if (!supabaseUrl || !serviceRoleKey || !bucket) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing Supabase Project URL, bucket, or serviceRoleKey",
          };
        }
        const res = await fetchWithTimeout(
          `${supabaseUrl}/storage/v1/bucket/${encodeURIComponent(bucket)}`,
          {
            headers: {
              apikey: serviceRoleKey,
              Authorization: `Bearer ${serviceRoleKey}`,
            },
          }
        );
        return {
          ok: res.ok,
          latencyMs: Date.now() - start,
          detail: res.ok
            ? `Supabase Storage bucket '${bucket}' reachable`
            : `Supabase Storage responded HTTP ${res.status}`,
        };
      }

      case "STRIPE": {
        const apiKey = input.credentials.secretKey ?? input.credentials.apiKey ?? "";
        if (!apiKey) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing Stripe secretKey",
          };
        }
        const base = (input.endpoint || "https://api.stripe.com").replace(/\/$/, "");
        const res = await fetchWithTimeout(`${base}/v1/balance`, {
          headers: { Authorization: `Bearer ${apiKey}` },
        });
        return {
          ok: res.ok,
          latencyMs: Date.now() - start,
          detail: res.ok
            ? "Stripe Billing API reachable"
            : `Stripe responded HTTP ${res.status}`,
        };
      }

      case "POSTHOG": {
        const apiKey = input.credentials.apiKey ?? input.credentials.personalApiKey ?? "";
        const host = (input.endpoint || "https://us.posthog.com").replace(/\/$/, "");
        const projectId = String(input.metadata?.projectId || "@current");
        if (!apiKey) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing PostHog apiKey",
          };
        }
        const res = await fetchWithTimeout(
          `${host}/api/projects/${encodeURIComponent(projectId)}/`,
          { headers: { Authorization: `Bearer ${apiKey}` } }
        );
        return {
          ok: res.ok,
          latencyMs: Date.now() - start,
          detail: res.ok
            ? "PostHog project API reachable"
            : `PostHog responded HTTP ${res.status}`,
        };
      }

      case "CUSTOM_WEBHOOK": {
        if (!input.endpoint) {
          return {
            ok: false,
            latencyMs: Date.now() - start,
            detail: "Missing webhook endpoint URL",
          };
        }
        const headers: Record<string, string> = {};
        const token = input.credentials.bearerToken ?? input.credentials.apiKey;
        if (token) {
          headers.Authorization = `Bearer ${token}`;
        }
        const res = await fetchWithTimeout(input.endpoint, {
          method: "HEAD",
          headers,
        });
        return {
          ok: res.status < 500,
          latencyMs: Date.now() - start,
          detail: `Webhook responded HTTP ${res.status}`,
        };
      }
    }
  } catch (err) {
    const raw = err instanceof Error ? err.message : "Probe error";
    return {
      ok: false,
      latencyMs: Date.now() - start,
      detail: redactPiiText(raw),
    };
  }
}
