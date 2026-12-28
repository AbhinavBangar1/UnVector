import crypto from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

export interface ApiCallResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}

export type UnVectorApiFetch = (
  endpointPath: string,
  init?: RequestInit
) => Promise<ApiCallResult>;

export function createHttpApiFetcher(
  baseUrl = process.env.UNVECTOR_API_URL ?? "http://localhost:4000",
  apiKey = process.env.UNVECTOR_API_KEY ?? "uv_demo_live_key_2026"
): UnVectorApiFetch {
  const normalizedBase = baseUrl.replace(/\/$/, "");

  return async (endpointPath, init = {}) => {
    const res = await fetch(`${normalizedBase}${endpointPath}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        ...(init.headers ?? {}),
      },
    });

    const data = (await res.json().catch(() => ({}))) as Record<
      string,
      unknown
    >;
    return {
      ok: res.ok,
      status: res.status,
      data,
    };
  };
}

function asJsonText(payload: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(payload, null, 2),
      },
    ],
  };
}

const IdentifierTypeEnum = z.enum(["EMAIL", "USER_ID", "PHONE", "EXTERNAL_ID"]);
const JurisdictionEnum = z.enum([
  "GLOBAL",
  "GDPR_ART_17",
  "CCPA_DELETE",
  "DPDP_INDIA",
  "LGPD_BRAZIL",
]);
const ProfileEnum = z.enum([
  "NONE",
  "STALE_VECTOR_RESIDUAL",
  "CRM_429_AND_503_RECOVERY",
  "TAX_RETENTION_AND_LEGAL_HOLD",
  "POSTHOG_ASYNC_POLLING",
]);

/**
 * Creates the UnVector MCP server with 4 human-gated tools.
 * Legal-hold approvals and force-purges remain strictly console-only.
 */
export function createUnVectorMcpServer(apiFetch: UnVectorApiFetch) {
  const server = new McpServer({
    name: "unvector-mcp",
    version: "0.1.0",
  });

  server.registerTool(
    "unvector_scan_preview",
    {
      title: "Preview Erasure Scan",
      description:
        "Read-only dry-run discovery and Policy Gatekeeper evaluation across connected stores without mutating any records.",
      inputSchema: {
        identifier_type: IdentifierTypeEnum,
        identifier: z.string().min(2).max(320),
        jurisdiction: JurisdictionEnum.optional(),
        profile: ProfileEnum.optional(),
      },
    },
    async ({ identifier_type, identifier, jurisdiction, profile }) => {
      const result = await apiFetch("/api/v1/erasure/preview", {
        method: "POST",
        body: JSON.stringify({
          identifier_type,
          identifier,
          jurisdiction: jurisdiction ?? "GLOBAL",
          profile: profile ?? "NONE",
          origin: "MCP",
        }),
      });

      if (!result.ok) {
        return {
          isError: true,
          ...asJsonText({
            error: result.data.error ?? `HTTP_${result.status}`,
            status: result.status,
            details: result.data,
          }),
        };
      }

      return asJsonText(result.data);
    }
  );

  server.registerTool(
    "unvector_request_erasure",
    {
      title: "Request Data Erasure",
      description:
        "Triggers the multi-agent erasure DAG across all active connectors with origin='MCP' and an auto-generated Idempotency-Key. Never returns raw PII.",
      inputSchema: {
        identifier_type: IdentifierTypeEnum,
        identifier: z.string().min(2).max(320),
        jurisdiction: JurisdictionEnum.optional(),
        profile: ProfileEnum.optional(),
        webhook_url: z.string().url().optional(),
      },
    },
    async ({ identifier_type, identifier, jurisdiction, profile, webhook_url }) => {
      const idempotencyKey = `mcp_${crypto.randomUUID()}`;
      const result = await apiFetch("/api/v1/erasure", {
        method: "POST",
        headers: {
          "Idempotency-Key": idempotencyKey,
        },
        body: JSON.stringify({
          identifier_type,
          identifier,
          jurisdiction: jurisdiction ?? "GLOBAL",
          profile: profile ?? "NONE",
          origin: "MCP",
          ...(webhook_url ? { webhook_url } : {}),
        }),
      });

      if (!result.ok) {
        return {
          isError: true,
          ...asJsonText({
            error: result.data.error ?? `HTTP_${result.status}`,
            status: result.status,
            details: result.data,
          }),
        };
      }

      return asJsonText(result.data);
    }
  );

  server.registerTool(
    "unvector_get_job_status",
    {
      title: "Get Erasure Job Status",
      description:
        "Polls live erasure status, quarantined residuals (such as Upstash chunk_03), pending DPO approvals, and hash-chain integrity.",
      inputSchema: {
        job_id: z.string().uuid(),
      },
    },
    async ({ job_id }) => {
      const result = await apiFetch(`/api/v1/erasure/${job_id}`, {
        method: "GET",
      });

      if (!result.ok) {
        return {
          isError: true,
          ...asJsonText({
            error: result.data.error ?? `HTTP_${result.status}`,
            status: result.status,
            details: result.data,
          }),
        };
      }

      return asJsonText(result.data);
    }
  );

  server.registerTool(
    "unvector_verify_receipt",
    {
      title: "Verify Signed Erasure Receipt",
      description:
        "Fetches the SHA-256 hash-chained Ed25519 receipt once cleared, or returns a structured CERTIFICATE_LOCKED refusal when DPO sign-off or quarantine purge is still pending.",
      inputSchema: {
        job_id: z.string().uuid(),
      },
    },
    async ({ job_id }) => {
      const result = await apiFetch(`/api/v1/erasure/${job_id}/receipt`, {
        method: "GET",
      });

      if (result.status === 409) {
        return asJsonText({
          locked: true,
          error: result.data.error ?? "CERTIFICATE_LOCKED",
          status: result.data.status ?? "NEEDS_ACTION",
          pending_approvals: result.data.pending_approvals ?? [],
          quarantined_items: result.data.quarantined_items ?? [],
          message:
            "Certificate is locked. Human DPO sign-off or quarantine force-purge is required in the UnVector console before receipt unlocks.",
        });
      }

      if (!result.ok) {
        return {
          isError: true,
          ...asJsonText({
            error: result.data.error ?? `HTTP_${result.status}`,
            status: result.status,
            details: result.data,
          }),
        };
      }

      return asJsonText({
        locked: false,
        ...result.data,
      });
    }
  );

  return server;
}
