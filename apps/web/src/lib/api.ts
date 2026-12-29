import type {
  AgentTrace,
  BenchmarkScenarioResult,
  ChaosProfile,
  ConnectorType,
  DagNode,
  IdentifierType,
  IntegrationInput,
  JobOrigin,
  JobState,
  Jurisdiction,
  PolicyAction,
  QuarantineItem,
  SignedReceipt,
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRecord,
  WorkspaceRole,
} from "@unvector/shared";
import { supabase } from "./supabase";

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, "") ?? "";

export interface JobRecord {
  id: string;
  workspaceId: string;
  subjectHash: string;
  identifierType: IdentifierType;
  jurisdiction: Jurisdiction;
  chaosProfile: ChaosProfile;
  origin?: JobOrigin;
  state: JobState;
  discoveredCount: number;
  hitlApprovedByHash: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobSnapshot {
  job: JobRecord;
  nodes: DagNode[];
  traces: AgentTrace[];
  quarantineItems: QuarantineItem[];
  receipt: SignedReceipt | null;
}

export interface ScanPreviewResult {
  preview: true;
  workspaceId: string;
  subjectHash: string;
  identifierType: IdentifierType;
  jurisdiction: Jurisdiction;
  chaosProfile: ChaosProfile;
  discoveredCount: number;
  summary: {
    erase: number;
    anonymizeRetain: number;
    holdBlocked: number;
  };
  requiresHitlApproval: boolean;
  nodes: DagNode[];
  traces: AgentTrace[];
}

export interface JobsListResponse {
  jobs: JobRecord[];
  summary: {
    total: number;
    certified: number;
    needsApproval: number;
    quarantined: number;
  };
}

export interface PublicIntegration {
  id: string;
  workspaceId: string;
  name: string;
  connectorType: ConnectorType;
  endpoint: string | null;
  lookupKey: string;
  defaultPolicy: PolicyAction;
  credentialKeys: string[];
  metadata: Record<string, unknown>;
  status: "CONNECTED" | "ERROR" | "DISABLED";
  lastLatencyMs: number | null;
  lastTestedAt: string | null;
  createdAt: string;
}

export interface PolicyRuleRecord {
  ruleId: string;
  dataCategory: string;
  conditionText: string;
  requiredAction: "DELETE" | "REDACT" | "ANONYMIZE" | "RETAIN";
  requiresApproval: boolean;
  legalBasis: string;
  isActive: boolean;
}

export interface PoliciesResponse {
  rules: PolicyRuleRecord[];
  counts: {
    total: number;
    active: number;
    erase: number;
    anonymizeRetain: number;
    holdBlocked: number;
  };
}

export interface PublicSigningKeyInfo {
  keyId: string;
  version: string;
  algorithm: "Ed25519";
  publicKeyPem: string;
  fingerprintSha256: string;
  certsSigned: number;
  status: "ACTIVE" | "RETIRED";
  createdAt: string;
}

export interface SigningKeysResponse {
  active: PublicSigningKeyInfo;
  pepper: {
    algorithm: "HMAC-SHA256";
    version: string;
    mode: "server-side-enclave";
    status: "ACTIVE";
  };
  history: PublicSigningKeyInfo[];
}

export interface WorkspaceMeResponse {
  workspace: WorkspaceRecord;
  member: WorkspaceMember;
  members: WorkspaceMember[];
  invites: WorkspaceInvite[];
}

export interface InvitePreviewResponse {
  workspaceName: string;
  email: string;
  role: WorkspaceRole;
  expiresAt: string;
}

export interface DeveloperOverviewResponse {
  liveStats: {
    totalJobs: number;
    apiJobs: number;
    mcpJobs: number;
    certifiedCount: number;
    blockedCount: number;
  };
  apiKeys: Array<{
    id: string;
    name: string;
    maskedKey: string;
    requests30d: string;
    lastUsed: string;
  }>;
  webhooks: Array<{
    id: string;
    endpoint: string;
    events: string;
    secret: string;
    deliveryRate: string;
  }>;
  mcpTools: Array<{
    id: string;
    name: string;
    isMono: boolean;
    accessLabel: string;
    accessTone: "blue" | "emerald" | "red";
    description: string;
    enabled: boolean;
    locked: boolean;
  }>;
}

export interface ChainVerifyResponse {
  jobId: string;
  chainValid: boolean;
  totalLinks: number;
  brokenAtIndex: number | null;
  merkleRoot: string;
  signatureValid: boolean;
  reason: string | null;
}

const CLIENT_CACHE_TTL_MS = 30_000;
const clientGetCache = new Map<string, { data: unknown; expiresAt: number }>();
const inflightGets = new Map<string, Promise<unknown>>();
let cachedToken: string | null | undefined;

if (supabase) {
  supabase.auth.onAuthStateChange((_event, session) => {
    cachedToken = session?.access_token ?? null;
    clientGetCache.clear();
  });
}

async function getAccessToken(): Promise<string | null> {
  if (!supabase) return null;
  if (cachedToken !== undefined) return cachedToken;
  const { data } = await supabase.auth.getSession();
  cachedToken = data.session?.access_token ?? null;
  return cachedToken;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const method = (init?.method ?? "GET").toUpperCase();

  if (method !== "GET") {
    clientGetCache.clear();
  } else {
    const now = Date.now();
    const hit = clientGetCache.get(path);
    if (hit && hit.expiresAt > now) {
      return hit.data as T;
    }
    const inflight = inflightGets.get(path);
    if (inflight) {
      return inflight as Promise<T>;
    }
  }

  const exec = (async (): Promise<T> => {
    const token = await getAccessToken();
    const authHeader: Record<string, string> = token
      ? { Authorization: `Bearer ${token}` }
      : {};

    const res = await fetch(`${API_BASE}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...authHeader,
        ...(init?.headers ?? {}),
      },
    });
    if (res.status === 401) {
      cachedToken = undefined;
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { message?: string; error?: string };
        msg = errBody.message ?? errBody.error ?? msg;
      } catch {
        // ignore non-json error bodies
      }
      throw new Error(msg);
    }
    if (res.status === 204) return undefined as T;
    const json = (await res.json()) as T;
    if (method === "GET") {
      clientGetCache.set(path, {
        data: json,
        expiresAt: Date.now() + CLIENT_CACHE_TTL_MS,
      });
    }
    return json;
  })();

  if (method === "GET") {
    inflightGets.set(path, exec);
    try {
      return await exec;
    } finally {
      inflightGets.delete(path);
    }
  }

  return exec;
}

export const api = {
  listJobs: () => requestJson<JobsListResponse>("/api/jobs"),
  getJob: (id: string) => requestJson<JobSnapshot>(`/api/jobs/${id}`),
  previewJob: (body: {
    subjectIdentifier: string;
    identifierType: IdentifierType;
    jurisdiction?: Jurisdiction;
    chaosProfile?: ChaosProfile;
  }) =>
    requestJson<ScanPreviewResult>("/api/jobs/preview", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  startJob: (body: {
    subjectIdentifier: string;
    identifierType: IdentifierType;
    jurisdiction?: Jurisdiction;
    chaosProfile?: ChaosProfile;
    autoExecute?: boolean;
  }) =>
    requestJson<JobSnapshot>("/api/jobs", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  approveJob: (
    id: string,
    body: { approverIdentifier: string; approveNodeIds?: string[]; overrideHolds?: boolean }
  ) =>
    requestJson<JobSnapshot>(`/api/jobs/${id}/approve`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  retryNode: (
    jobId: string,
    nodeId: string,
    body: { resolutionNote?: string; overrideChaos?: boolean }
  ) =>
    requestJson<JobSnapshot>(`/api/jobs/${jobId}/retry/${nodeId}`, {
      method: "POST",
      body: JSON.stringify(body),
    }),
  verifyChain: (id: string) =>
    requestJson<ChainVerifyResponse>(`/api/jobs/${id}/verify-chain`, {
      method: "POST",
    }),
  getReceipt: (id: string) =>
    requestJson<{
      receipt: SignedReceipt;
      chainValid: boolean;
      signatureValid: boolean;
      traces: AgentTrace[];
    }>(`/api/jobs/${id}/receipt`),
  certificatePdfUrl: (id: string) => `${API_BASE}/api/jobs/${id}/certificate.pdf`,
  downloadCertificatePdf: async (id: string) => {
    const token = await getAccessToken();
    const res = await fetch(`${API_BASE}/api/jobs/${id}/certificate.pdf`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      throw new Error(`Failed to download certificate PDF (HTTP ${res.status})`);
    }
    const blob = await res.blob();
    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = objectUrl;
    a.download = `unvector-certificate-${id}.pdf`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },
  resetDemoData: () =>
    requestJson<{ ok: true; workspaceId: string; deletedJobs: number }>(
      "/api/jobs/reset-demo",
      { method: "POST" }
    ),

  listIntegrations: () =>
    requestJson<{ integrations: PublicIntegration[] }>("/api/integrations"),
  createIntegration: (body: IntegrationInput) =>
    requestJson<{ integration: PublicIntegration }>("/api/integrations", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateIntegration: (
    id: string,
    body: Partial<IntegrationInput> & { status?: "CONNECTED" | "ERROR" | "DISABLED" }
  ) =>
    requestJson<{ integration: PublicIntegration }>(`/api/integrations/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  testIntegration: (id: string) =>
    requestJson<{
      integration?: PublicIntegration;
      probe?: { ok: boolean; latencyMs: number; detail?: string };
      ok?: boolean;
      latencyMs?: number;
      detail?: string;
      message?: string;
    }>(`/api/integrations/${id}/test`, { method: "POST" }),

  listPolicies: (params?: { search?: string; action?: string }) => {
    const qs = new URLSearchParams();
    if (params?.search) qs.set("search", params.search);
    if (params?.action) qs.set("action", params.action);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return requestJson<PoliciesResponse>(`/api/policies${suffix}`);
  },
  createPolicy: (body: Omit<PolicyRuleRecord, "ruleId"> & { ruleId?: string }) =>
    requestJson<{ rule: PolicyRuleRecord }>("/api/policies", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updatePolicy: (ruleId: string, patch: Partial<Omit<PolicyRuleRecord, "ruleId">>) =>
    requestJson<{ rule: PolicyRuleRecord }>(`/api/policies/${ruleId}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),

  getSigningKeys: () => requestJson<SigningKeysResponse>("/api/keys"),
  rotateSigningKey: () =>
    requestJson<SigningKeysResponse>("/api/keys/rotate", { method: "POST" }),

  runBenchmarks: () =>
    requestJson<{
      total: number;
      passed: number;
      failed: number;
      results: BenchmarkScenarioResult[];
    }>("/api/benchmarks/run", { method: "POST" }),

  getDeveloperOverview: () =>
    requestJson<DeveloperOverviewResponse>("/api/developers/overview"),
  createDeveloperApiKey: (name: string) =>
    requestJson<{
      apiKey: DeveloperOverviewResponse["apiKeys"][number];
      rawKey: string;
    }>("/api/developers/api-keys", {
      method: "POST",
      body: JSON.stringify({ name }),
    }),
  revealDeveloperApiKey: async (id: string): Promise<{ rawKey: string }> => {
    const token = await getAccessToken();
    const res = await fetch(
      `${API_BASE}/api/developers/api-keys/${encodeURIComponent(id)}/reveal`,
      {
        method: "GET",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      }
    );
    if (res.status === 401) {
      cachedToken = undefined;
    }
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const errBody = (await res.json()) as { message?: string; error?: string };
        msg = errBody.message ?? errBody.error ?? msg;
      } catch {
        // ignore non-json error bodies
      }
      throw new Error(msg);
    }
    return (await res.json()) as { rawKey: string };
  },
  revokeDeveloperApiKey: (id: string) =>
    requestJson<void>(`/api/developers/api-keys/${id}`, { method: "DELETE" }),
  createDeveloperWebhook: (endpoint: string, events: string) =>
    requestJson<{ webhook: DeveloperOverviewResponse["webhooks"][number] }>(
      "/api/developers/webhooks",
      {
        method: "POST",
        body: JSON.stringify({ endpoint, events }),
      }
    ),
  deleteDeveloperWebhook: (id: string) =>
    requestJson<void>(`/api/developers/webhooks/${id}`, { method: "DELETE" }),
  testDeveloperWebhook: (id: string) =>
    requestJson<{
      delivered: boolean;
      statusCode: number | null;
      latencyMs: number;
    }>(`/api/developers/webhooks/${id}/test`, { method: "POST" }),
  toggleDeveloperMcpTool: (id: string, enabled: boolean) =>
    requestJson<{ tool: DeveloperOverviewResponse["mcpTools"][number] }>(
      `/api/developers/mcp-tools/${id}`,
      {
        method: "PATCH",
        body: JSON.stringify({ enabled }),
      }
    ),

  previewWorkspaceInvite: (token: string) =>
    requestJson<InvitePreviewResponse>(
      `/api/workspaces/invites/${encodeURIComponent(token)}`
    ),
  getMyWorkspace: () => requestJson<WorkspaceMeResponse>("/api/workspaces/me"),
  bootstrapWorkspace: (body: {
    workspaceName?: string;
    fullName?: string;
    email?: string;
    inviteToken?: string;
  }) =>
    requestJson<WorkspaceMeResponse>("/api/workspaces/bootstrap", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateWorkspaceSettings: (body: {
    name?: string;
    allowedDomain?: string | null;
  }) =>
    requestJson<{ workspace: WorkspaceRecord }>("/api/workspaces/me", {
      method: "PATCH",
      body: JSON.stringify(body),
    }),
  createWorkspaceInvite: (email: string, role: WorkspaceRole) =>
    requestJson<{ invite: WorkspaceInvite; invitePath: string }>(
      "/api/workspaces/invites",
      {
        method: "POST",
        body: JSON.stringify({ email, role }),
      }
    ),
  revokeWorkspaceInvite: (id: string) =>
    requestJson<void>(`/api/workspaces/invites/${id}`, { method: "DELETE" }),
  updateWorkspaceMemberRole: (userId: string, role: WorkspaceRole) =>
    requestJson<{ member: WorkspaceMember }>(
      `/api/workspaces/members/${encodeURIComponent(userId)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ role }),
      }
    ),
  removeWorkspaceMember: (userId: string) =>
    requestJson<void>(`/api/workspaces/members/${encodeURIComponent(userId)}`, {
      method: "DELETE",
    }),
};
