import { z } from "zod";

export const JobStateSchema = z.enum([
  "INGESTED",
  "DISCOVERED",
  "POLICY_GATED",
  "EXECUTING",
  "VERIFYING",
  "QUARANTINED",
  "CERTIFIED",
]);
export type JobState = z.infer<typeof JobStateSchema>;

export const ConnectorTypeSchema = z.enum([
  "POSTGRES",
  "UPSTASH_VECTOR",
  "HUBSPOT_CRM",
  "R2_LOGS",
  "STRIPE",
  "POSTHOG",
  "AWS_S3",
  "SUPABASE_STORAGE",
  "CUSTOM_WEBHOOK",
]);
export type ConnectorType = z.infer<typeof ConnectorTypeSchema>;

export const PolicyActionSchema = z.enum([
  "ERASE",
  "ANONYMIZE_RETAIN",
  "HOLD_BLOCKED",
]);
export type PolicyAction = z.infer<typeof PolicyActionSchema>;

export const NodeStatusSchema = z.enum([
  "PENDING",
  "AWAITING_APPROVAL",
  "EXECUTING",
  "MUTATED",
  "VERIFIED_EMPTY",
  "RETAINED",
  "HELD",
  "QUARANTINED",
]);
export type NodeStatus = z.infer<typeof NodeStatusSchema>;

export const ChaosProfileSchema = z.enum([
  "NONE",
  "CRM_429_AND_503_RECOVERY",
  "STALE_VECTOR_RESIDUAL",
  "TAX_RETENTION_AND_LEGAL_HOLD",
  "POSTHOG_ASYNC_POLLING",
]);
export type ChaosProfile = z.infer<typeof ChaosProfileSchema>;

export const AgentRoleSchema = z.enum([
  "INGESTION_RESOLVER",
  "DISCOVERY_PLANNER",
  "POLICY_GATEKEEPER",
  "CONNECTOR_EXECUTOR",
  "ADVERSARIAL_VERIFIER",
]);
export type AgentRole = z.infer<typeof AgentRoleSchema>;

export const ToolScopeSchema = z.enum(["INGEST", "READ_ONLY", "WRITE_SCOPED"]);
export type ToolScope = z.infer<typeof ToolScopeSchema>;

export const IntegrationInputSchema = z.object({
  name: z.string().min(2).max(80),
  connectorType: ConnectorTypeSchema,
  endpoint: z.string().min(1).max(500).optional(),
  lookupKey: z.string().min(1).max(120).default("subject_hash"),
  defaultPolicy: PolicyActionSchema.default("ERASE"),
  credentials: z.record(z.string(), z.string()).default({}),
  metadata: z.record(z.string(), z.unknown()).default({}),
});
export type IntegrationInput = z.infer<typeof IntegrationInputSchema>;

export const IdentifierTypeSchema = z.enum([
  "EMAIL",
  "USER_ID",
  "PHONE",
  "EXTERNAL_ID",
]);
export type IdentifierType = z.infer<typeof IdentifierTypeSchema>;

export const JurisdictionSchema = z.enum([
  "GLOBAL",
  "GDPR_ART_17",
  "CCPA_DELETE",
  "DPDP_INDIA",
  "LGPD_BRAZIL",
]);
export type Jurisdiction = z.infer<typeof JurisdictionSchema>;

export const JobOriginSchema = z.enum(["UI", "API", "MCP"]);
export type JobOrigin = z.infer<typeof JobOriginSchema>;

export const DsarRequestSchema = z.object({
  subjectIdentifier: z.string().min(2).max(320),
  identifierType: IdentifierTypeSchema,
  jurisdiction: JurisdictionSchema.default("GLOBAL"),
  chaosProfile: ChaosProfileSchema.default("NONE"),
  workspaceId: z.string().uuid().optional(),
  autoExecute: z.boolean().default(true),
  origin: JobOriginSchema.default("UI"),
  idempotencyKey: z.string().min(1).max(160).optional(),
  webhookUrl: z.string().url().max(500).optional(),
});
export type DsarRequest = z.infer<typeof DsarRequestSchema>;

export const PublicErasureRequestSchema = z.object({
  identifier_type: IdentifierTypeSchema,
  identifier: z.string().min(2).max(320),
  jurisdiction: JurisdictionSchema.default("GLOBAL"),
  profile: ChaosProfileSchema.default("NONE"),
  origin: z.enum(["API", "MCP"]).default("API"),
  webhook_url: z.string().url().max(500).optional(),
});
export type PublicErasureRequest = z.infer<typeof PublicErasureRequestSchema>;

export const DagNodeSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  integrationId: z.string().nullable(),
  storeType: ConnectorTypeSchema,
  entityName: z.string(),
  recordCount: z.number().int().nonnegative(),
  dependsOn: z.array(z.string()),
  policyAction: PolicyActionSchema,
  policyReason: z.string(),
  status: NodeStatusSchema,
  idempotencyKey: z.string(),
  retryCount: z.number().int().nonnegative().default(0),
  requiresApproval: z.boolean().default(false),
  approvedByHash: z.string().nullable().default(null),
  latencyMs: z.number().int().nonnegative().default(0),
});
export type DagNode = z.infer<typeof DagNodeSchema>;

export const AgentTraceSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  nodeId: z.string().nullable(),
  agentRole: AgentRoleSchema,
  toolScope: ToolScopeSchema,
  attemptId: z.string(),
  summary: z.string(),
  inputHash: z.string(),
  outputHash: z.string(),
  latencyMs: z.number().int().nonnegative(),
  prevTraceHash: z.string(),
  traceHash: z.string(),
  createdAt: z.string(),
});
export type AgentTrace = z.infer<typeof AgentTraceSchema>;

export const QuarantineItemSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  nodeId: z.string(),
  storeType: ConnectorTypeSchema,
  entityName: z.string(),
  failureCode: z.string(),
  diagnosticSummary: z.string(),
  residualCount: z.number().int().nonnegative(),
  similarityScore: z.number().nullable().default(null),
  resolutionNote: z.string().nullable().default(null),
  resolvedAt: z.string().nullable().default(null),
});
export type QuarantineItem = z.infer<typeof QuarantineItemSchema>;

export const SignedReceiptSchema = z.object({
  id: z.string(),
  jobId: z.string(),
  subjectHash: z.string(),
  merkleRoot: z.string(),
  signatureEd25519: z.string(),
  publicKeyId: z.string(),
  publicKeyPem: z.string(),
  nodeCount: z.number().int().nonnegative(),
  traceCount: z.number().int().nonnegative(),
  zeroPiiVerified: z.boolean(),
  issuedAt: z.string(),
});
export type SignedReceipt = z.infer<typeof SignedReceiptSchema>;

export const BenchmarkScenarioResultSchema = z.object({
  scenario: ChaosProfileSchema,
  jobId: z.string(),
  finalState: JobStateSchema,
  passed: z.boolean(),
  latencyMs: z.number().int().nonnegative(),
  assertions: z.object({
    zeroPiiInLogs: z.boolean(),
    idempotencyMaintained: z.boolean(),
    hashChainValid: z.boolean(),
    expectedOutcomeMatched: z.boolean(),
  }),
  notes: z.string(),
});
export type BenchmarkScenarioResult = z.infer<typeof BenchmarkScenarioResultSchema>;

export const WorkspaceRoleSchema = z.enum(["OWNER", "ADMIN", "DPO", "AUDITOR"]);
export type WorkspaceRole = z.infer<typeof WorkspaceRoleSchema>;

export const WorkspaceRecordSchema = z.object({
  id: z.string(),
  name: z.string().min(1).max(120),
  slug: z.string().min(1).max(120),
  allowedDomain: z.string().nullable(),
  createdAt: z.string(),
});
export type WorkspaceRecord = z.infer<typeof WorkspaceRecordSchema>;

export const WorkspaceMemberSchema = z.object({
  workspaceId: z.string(),
  userId: z.string(),
  email: z.string().email(),
  fullName: z.string().min(1).max(120),
  role: WorkspaceRoleSchema,
  joinedAt: z.string(),
});
export type WorkspaceMember = z.infer<typeof WorkspaceMemberSchema>;

export const WorkspaceInviteSchema = z.object({
  id: z.string(),
  workspaceId: z.string(),
  email: z.string().email(),
  role: WorkspaceRoleSchema,
  token: z.string(),
  invitedByEmail: z.string().email(),
  expiresAt: z.string(),
  acceptedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type WorkspaceInvite = z.infer<typeof WorkspaceInviteSchema>;

export const BootstrapWorkspaceSchema = z.object({
  workspaceName: z.string().trim().min(1).max(120).optional(),
  fullName: z.string().trim().min(1).max(120).optional(),
  email: z.string().trim().email().optional(),
  inviteToken: z.string().trim().min(8).max(128).optional(),
});

export const CreateWorkspaceInviteSchema = z.object({
  email: z.string().trim().email(),
  role: WorkspaceRoleSchema.default("DPO"),
});

export const UpdateWorkspaceSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  allowedDomain: z.string().trim().max(120).nullable().optional(),
});

export const UpdateMemberRoleSchema = z.object({
  role: WorkspaceRoleSchema,
});
