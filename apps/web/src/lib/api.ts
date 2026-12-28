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
} from "@unvector/shared";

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

export interface ChainVerifyResponse {
  jobId: string;
  chainValid: boolean;
  totalLinks: number;
  brokenAtIndex: number | null;
  merkleRoot: string;
  signatureValid: boolean;
  reason: string | null;
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
  });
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
  return (await res.json()) as T;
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
    requestJson<{ ok: boolean; latencyMs: number; message?: string }>(
      `/api/integrations/${id}/test`,
      { method: "POST" }
    ),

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
};
