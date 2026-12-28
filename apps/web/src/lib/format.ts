import type {
  AgentRole,
  ChaosProfile,
  ConnectorType,
  IdentifierType,
  JobOrigin,
  JobState,
  Jurisdiction,
  PolicyAction,
} from "@unvector/shared";

export function shortHash(value: string, head = 11, tail = 4): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export function formatTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const IDENTIFIER_LABELS: Record<IdentifierType, string> = {
  EMAIL: "Email",
  USER_ID: "User ID",
  PHONE: "Phone",
  EXTERNAL_ID: "External ID",
};

export const IDENTIFIER_PLACEHOLDERS: Record<IdentifierType, string> = {
  EMAIL: "chidi.chevalier.4@proton.test",
  USER_ID: "usr_00004",
  PHONE: "+1-555-019-4821",
  EXTERNAL_ID: "cus_ext_99401",
};

export const JURISDICTION_LABELS: Record<Jurisdiction, string> = {
  GLOBAL: "Global Multi-Regime",
  GDPR_ART_17: "EU GDPR (Art. 17)",
  CCPA_DELETE: "US CCPA / CPRA",
  DPDP_INDIA: "India DPDP Act",
  LGPD_BRAZIL: "Brazil LGPD",
};

export const CHAOS_PROFILE_OPTIONS: Array<{
  value: ChaosProfile;
  label: string;
  hint: string;
}> = [
  {
    value: "NONE",
    label: "Clean Erasure",
    hint: "Standard verified deletion across all 7 stores",
  },
  {
    value: "STALE_VECTOR_RESIDUAL",
    label: "Stale Vector Residual",
    hint: "Upstash returns 200 OK while chunk_03 lingers in unmerged segment",
  },
  {
    value: "CRM_429_AND_503_RECOVERY",
    label: "FK Dependency + CRM 429",
    hint: "Open support ticket blocks hard delete & HubSpot throttles HTTP 429",
  },
  {
    value: "TAX_RETENTION_AND_LEGAL_HOLD",
    label: "Stripe Tax + Dispute Hold",
    hint: "Statutory 7Y tax anonymization + legal hold requiring DPO sign-off",
  },
  {
    value: "POSTHOG_ASYNC_POLLING",
    label: "PostHog Async Polling",
    hint: "202 Accepted queued deletion verified via adversarial polling",
  },
];

export const CONNECTOR_LABELS: Record<ConnectorType, string> = {
  POSTGRES: "Supabase Production DB",
  UPSTASH_VECTOR: "Upstash RAG Index",
  HUBSPOT_CRM: "HubSpot Sales CRM",
  R2_LOGS: "Cloudflare R2 Audit Logs",
  STRIPE: "Stripe Billing & Disputes",
  POSTHOG: "PostHog Product Analytics",
  AWS_S3: "AWS S3 Evidence Bucket",
  SUPABASE_STORAGE: "Supabase Storage Bucket",
  CUSTOM_WEBHOOK: "Custom Webhook Target",
};

export const AGENT_ROLE_LABELS: Record<AgentRole, string> = {
  INGESTION_RESOLVER: "Ingestion",
  DISCOVERY_PLANNER: "Discovery",
  POLICY_GATEKEEPER: "Policy",
  CONNECTOR_EXECUTOR: "Executor",
  ADVERSARIAL_VERIFIER: "Verifier",
};

export const POLICY_ACTION_LABELS: Record<PolicyAction, string> = {
  ERASE: "Erase",
  ANONYMIZE_RETAIN: "Anonymize & Retain",
  HOLD_BLOCKED: "Legal Hold",
};

export function getJobStatusMeta(state: JobState): {
  label: string;
  dotClass: string;
  pillClass: string;
} {
  switch (state) {
    case "CERTIFIED":
      return {
        label: "Verified Empty",
        dotClass: "bg-[var(--uv-emerald)]",
        pillClass:
          "border-[#A7F3D0] bg-[var(--uv-emerald-tint)] text-[var(--uv-emerald)]",
      };
    case "POLICY_GATED":
      return {
        label: "Needs Approval",
        dotClass: "bg-[var(--uv-amber)]",
        pillClass:
          "border-[#FCD34D] bg-[var(--uv-amber-tint)] text-[var(--uv-amber)]",
      };
    case "QUARANTINED":
      return {
        label: "Failed Check",
        dotClass: "bg-[var(--uv-red)]",
        pillClass:
          "border-[#FECACA] bg-[var(--uv-red-tint)] text-[var(--uv-red)]",
      };
    case "EXECUTING":
    case "VERIFYING":
      return {
        label: state === "EXECUTING" ? "Executing" : "Verifying",
        dotClass: "bg-[var(--uv-blue)]",
        pillClass:
          "border-[#BFDBFE] bg-[var(--uv-blue-tint)] text-[var(--uv-blue)]",
      };
    default:
      return {
        label: state === "INGESTED" ? "Ingested" : "Discovered",
        dotClass: "bg-[var(--uv-muted)]",
        pillClass:
          "border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[var(--uv-ink-soft)]",
      };
  }
}

export function getOriginMeta(origin: JobOrigin = "UI"): {
  label: JobOrigin;
  pillClass: string;
} {
  switch (origin) {
    case "API":
      return {
        label: "API",
        pillClass:
          "border-[#BFDBFE] bg-[var(--uv-blue-tint)] text-[var(--uv-blue)]",
      };
    case "MCP":
      return {
        label: "MCP",
        pillClass:
          "border-[#A7F3D0] bg-[var(--uv-emerald-tint)] text-[var(--uv-emerald)]",
      };
    default:
      return {
        label: "UI",
        pillClass:
          "border-[var(--uv-border)] bg-[var(--uv-card)] text-[var(--uv-ink-soft)]",
      };
  }
}

export function extractTelemetryChips(summary: string): string[] {
  const chips: string[] = [];
  if (/429/i.test(summary) && /200/i.test(summary)) chips.push("429 -> 200");
  else if (/202/i.test(summary) && /verif/i.test(summary)) chips.push("202 -> verified");
  else if (/200\s*OK/i.test(summary)) chips.push("200 OK");

  const scoreMatch = summary.match(/score\s+([0-9.]+)/i);
  if (scoreMatch) chips.push(`score ${scoreMatch[1]}`);

  return chips;
}

export function downloadFile(
  content: string,
  filename: string,
  mimeType: string
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}
