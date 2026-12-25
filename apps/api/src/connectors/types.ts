import type {
  ChaosProfile,
  ConnectorType,
  IdentifierType,
  PolicyAction,
} from "@unvector/shared";
import type { DecryptedIntegration } from "../integrations/registry.js";

/**
 * Ephemeral in-memory subject handles used strictly during active execution.
 * Never persisted to agent_traces, quarantine_items, or signed_receipts.
 */
export interface SubjectHandles {
  subjectHash: string;
  identifierType: IdentifierType;
  primaryValue: string;
  aliases: string[];
  resolvedUserId?: string;
}

export interface DiscoveredEntity {
  entityName: string;
  dataCategory: string;
  recordCount: number;
  dependsOnEntities: string[];
  legalHoldDetected: boolean;
  legalHoldReason?: string;
  statutoryRetentionDetected: boolean;
  metadata?: Record<string, unknown>;
}

export interface MutationContext {
  jobId: string;
  nodeId: string;
  idempotencyKey: string;
  chaosProfile?: ChaosProfile;
}

export interface MutationResult {
  mutatedCount: number;
  actionApplied: PolicyAction | "REDACTED" | "TOMBSTONED";
  summary: string;
  asyncPollToken?: string;
  externalIdHash?: string;
}

export interface VerificationResult {
  verifiedEmpty: boolean;
  residualCount: number;
  asyncPending?: boolean;
  similarityScore?: number;
  failureCode?: string;
  diagnosticSummary: string;
}

export interface ReadOnlyAdapter {
  readonly connectorType: ConnectorType;
  discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]>;
  verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles,
    options?: { chaosProfile?: ChaosProfile; pollToken?: string; pollAttempt?: number }
  ): Promise<VerificationResult>;
}

export interface WriteScopedAdapter {
  readonly connectorType: ConnectorType;
  executeMutation(
    integration: DecryptedIntegration,
    entityName: string,
    action: PolicyAction,
    handles: SubjectHandles,
    context: MutationContext
  ): Promise<MutationResult>;
}

export type ConnectorAdapter = ReadOnlyAdapter & WriteScopedAdapter;

/**
 * Enforces strict runtime Read/Write isolation for Discovery & Adversarial Verifier agents.
 */
export function asReadOnlyAdapter(adapter: ConnectorAdapter): ReadOnlyAdapter {
  return {
    connectorType: adapter.connectorType,
    discover: adapter.discover.bind(adapter),
    verifyAbsent: adapter.verifyAbsent.bind(adapter),
  };
}
