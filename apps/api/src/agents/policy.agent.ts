import type {
  AgentTrace,
  ChaosProfile,
  DagNode,
  PolicyAction,
} from "@unvector/shared";
import { buildTraceEntry } from "../crypto/hash-chain.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import { getPool } from "../db/pool.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";
import type { RawDiscoveredItem } from "./discovery.agent.js";
import { ReasoningProvider } from "./reasoning.provider.js";

export interface PolicyRuleRecord {
  ruleId: string;
  dataCategory: string;
  conditionText: string;
  requiredAction: "DELETE" | "REDACT" | "ANONYMIZE" | "RETAIN";
  requiresApproval: boolean;
  legalBasis: string;
  isActive: boolean;
}

export const DEFAULT_POLICY_RULES: PolicyRuleRecord[] = [
  { ruleId: "rule_01", dataCategory: "USER_PROFILE", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_02", dataCategory: "SECONDARY_IDENTIFIER", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_03", dataCategory: "SEARCH_INDEX_ENTRY", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_04", dataCategory: "CACHE_ENTRY", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_05", dataCategory: "SUPPORT_MESSAGE", conditionText: "Shared conversation context", requiredAction: "REDACT", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_06", dataCategory: "SUPPORT_ATTACHMENT", conditionText: "Subject-only attachment", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_07", dataCategory: "ANALYTICS_PROFILE", conditionText: "Record attributable to user", requiredAction: "ANONYMIZE", requiresApproval: false, legalBasis: "CCPA Sec. 1798.105 / GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_08", dataCategory: "PRODUCT_TELEMETRY", conditionText: "Record attributable to user", requiredAction: "ANONYMIZE", requiresApproval: false, legalBasis: "CCPA Sec. 1798.105 / GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_09", dataCategory: "USER_EXPORT", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_10", dataCategory: "MARKETING_PROFILE", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_11", dataCategory: "EMAIL_DELIVERY_LOG", conditionText: "Log contains email", requiredAction: "REDACT", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
  { ruleId: "rule_12", dataCategory: "SECURITY_AUDIT_LOG", conditionText: "Within statutory 7-yr retention", requiredAction: "RETAIN", requiresApproval: true, legalBasis: "GDPR Art. 17(3)(b) Statutory Tax", isActive: true },
  { ruleId: "rule_13", dataCategory: "LEGAL_HOLD_RECORD", conditionText: "Active legal hold or open dispute", requiredAction: "RETAIN", requiresApproval: true, legalBasis: "GDPR Art. 17(3)(e) Legal Claim", isActive: true },
  { ruleId: "rule_14", dataCategory: "BACKUP_ARCHIVE", conditionText: "Restore access blocked via webhook/restore guard", requiredAction: "RETAIN", requiresApproval: false, legalBasis: "GDPR Art. 17(2) Anti-Reingestion", isActive: true },
  { ruleId: "rule_15", dataCategory: "ACCOUNT_TOMBSTONE", conditionText: "Preserve stable user_id reference", requiredAction: "REDACT", requiresApproval: false, legalBasis: "GDPR Art. 17(1)", isActive: true },
];

const memoryPolicyRulesByWorkspace = new Map<string, PolicyRuleRecord[]>();

function getMemoryRules(workspaceId: string): PolicyRuleRecord[] {
  let list = memoryPolicyRulesByWorkspace.get(workspaceId);
  if (!list) {
    list = DEFAULT_POLICY_RULES.map((r) => ({ ...r }));
    memoryPolicyRulesByWorkspace.set(workspaceId, list);
  }
  return list;
}

export async function listWorkspacePolicyRules(
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PolicyRuleRecord[]> {
  try {
    const { rows } = await getPool().query<{
      rule_id: string;
      data_category: string;
      condition_text: string;
      required_action: "DELETE" | "REDACT" | "ANONYMIZE" | "RETAIN";
      requires_approval: boolean;
      legal_basis?: string;
      is_active?: boolean;
    }>(
      `SELECT rule_id, data_category, condition_text, required_action, requires_approval,
              COALESCE(legal_basis, 'GDPR Art. 17(1)') AS legal_basis,
              COALESCE(is_active, TRUE) AS is_active
       FROM policy_rules WHERE workspace_id = $1 ORDER BY rule_id ASC`,
      [workspaceId]
    );
    if (rows.length === 0) return getMemoryRules(workspaceId);
    return rows.map((r) => ({
      ruleId: r.rule_id,
      dataCategory: r.data_category,
      conditionText: r.condition_text,
      requiredAction: r.required_action,
      requiresApproval: r.requires_approval,
      legalBasis: r.legal_basis ?? "GDPR Art. 17(1)",
      isActive: r.is_active ?? true,
    }));
  } catch {
    return getMemoryRules(workspaceId);
  }
}

export async function loadWorkspacePolicyRules(
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PolicyRuleRecord[]> {
  const all = await listWorkspacePolicyRules(workspaceId);
  return all.filter((r) => r.isActive);
}

export async function createWorkspacePolicyRule(
  input: Omit<PolicyRuleRecord, "ruleId"> & { ruleId?: string },
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PolicyRuleRecord> {
  const existing = await listWorkspacePolicyRules(workspaceId);
  const ruleId =
    input.ruleId ?? `rule_${String(existing.length + 1).padStart(2, "0")}`;
  const record: PolicyRuleRecord = {
    ruleId,
    dataCategory: input.dataCategory,
    conditionText: input.conditionText,
    requiredAction: input.requiredAction,
    requiresApproval: input.requiresApproval,
    legalBasis: input.legalBasis,
    isActive: input.isActive,
  };

  try {
    await getPool().query(
      `INSERT INTO policy_rules (rule_id, workspace_id, data_category, condition_text, required_action, requires_approval, legal_basis, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        record.ruleId,
        workspaceId,
        record.dataCategory,
        record.conditionText,
        record.requiredAction,
        record.requiresApproval,
        record.legalBasis,
        record.isActive,
      ]
    );
  } catch {
    const list = getMemoryRules(workspaceId);
    if (list.some((r) => r.ruleId === record.ruleId)) {
      throw new Error(`Rule ${record.ruleId} already exists`);
    }
    list.push(record);
  }
  return record;
}

export async function updateWorkspacePolicyRule(
  ruleId: string,
  patch: Partial<Omit<PolicyRuleRecord, "ruleId">>,
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PolicyRuleRecord | null> {
  try {
    const { rows } = await getPool().query<{
      rule_id: string;
      data_category: string;
      condition_text: string;
      required_action: "DELETE" | "REDACT" | "ANONYMIZE" | "RETAIN";
      requires_approval: boolean;
      legal_basis: string;
      is_active: boolean;
    }>(
      `UPDATE policy_rules
       SET data_category = COALESCE($3, data_category),
           condition_text = COALESCE($4, condition_text),
           required_action = COALESCE($5, required_action),
           requires_approval = COALESCE($6, requires_approval),
           legal_basis = COALESCE($7, legal_basis),
           is_active = COALESCE($8, is_active)
       WHERE workspace_id = $1 AND rule_id = $2
       RETURNING rule_id, data_category, condition_text, required_action, requires_approval, legal_basis, is_active`,
      [
        workspaceId,
        ruleId,
        patch.dataCategory ?? null,
        patch.conditionText ?? null,
        patch.requiredAction ?? null,
        patch.requiresApproval ?? null,
        patch.legalBasis ?? null,
        patch.isActive ?? null,
      ]
    );
    if (rows[0]) {
      const r = rows[0];
      return {
        ruleId: r.rule_id,
        dataCategory: r.data_category,
        conditionText: r.condition_text,
        requiredAction: r.required_action,
        requiresApproval: r.requires_approval,
        legalBasis: r.legal_basis,
        isActive: r.is_active,
      };
    }
  } catch {
    // Fall back cleanly to memory store when database isn't connected
  }

  const list = getMemoryRules(workspaceId);
  const idx = list.findIndex((r) => r.ruleId === ruleId);
  if (idx === -1) return null;
  list[idx] = { ...list[idx], ...patch };
  return list[idx];
}

export interface PolicyGateOutput {
  nodes: DagNode[];
  requiresHitlApproval: boolean;
  summary: {
    erase: number;
    anonymizeRetain: number;
    holdBlocked: number;
  };
  trace: AgentTrace;
}

/**
 * Agent 3: Policy & Legal-Hold Gatekeeper (READ-ONLY + HITL Gate).
 * Evaluates statutory retention and active dispute/legal holds per DAG node.
 */
export async function runPolicyGatekeeperAgent(params: {
  jobId: string;
  items: RawDiscoveredItem[];
  nodes: DagNode[];
  prevTraceHash: string;
  chaosProfile?: ChaosProfile;
  rules?: PolicyRuleRecord[];
  reasoning?: ReasoningProvider;
}): Promise<PolicyGateOutput> {
  const start = Date.now();
  const rules = params.rules ?? DEFAULT_POLICY_RULES;
  const ruleMap = new Map(rules.map((r) => [r.dataCategory, r]));
  const reasoning = params.reasoning ?? new ReasoningProvider();

  const itemByNodeId = new Map(params.items.map((it) => [it.nodeId, it]));
  let erase = 0;
  let anonymizeRetain = 0;
  let holdBlocked = 0;
  let requiresHitlApproval = false;

  const evaluatedPending: Array<{
    node: DagNode;
    dataCategory: string;
    policyAction: PolicyAction;
    needsApproval: boolean;
    hasLegalHold: boolean;
    legalHoldReason?: string;
  }> = [];

  for (const node of params.nodes) {
    const raw = itemByNodeId.get(node.id);
    const entity = raw?.entity;
    const rule = ruleMap.get(entity?.dataCategory ?? "USER_PROFILE");

    const forceHoldChaos =
      params.chaosProfile === "TAX_RETENTION_AND_LEGAL_HOLD" &&
      (entity?.entityName === "app_orders" ||
        entity?.entityName === "stripe_disputes" ||
        entity?.entityName === "stripe_customers" ||
        entity?.entityName === "app_support_tickets");

    const hasLegalHold = Boolean(entity?.legalHoldDetected) ||
      (params.chaosProfile === "TAX_RETENTION_AND_LEGAL_HOLD" &&
        (entity?.entityName === "stripe_disputes" || entity?.entityName === "app_support_tickets"));

    const hasStatutory =
      Boolean(entity?.statutoryRetentionDetected) ||
      (params.chaosProfile === "TAX_RETENTION_AND_LEGAL_HOLD" &&
        entity?.entityName === "app_orders");

    let policyAction: PolicyAction = "ERASE";
    let needsApproval = false;

    if (hasLegalHold) {
      policyAction = "HOLD_BLOCKED";
      needsApproval = true;
      holdBlocked++;
    } else if (
      hasStatutory ||
      rule?.requiredAction === "REDACT" ||
      rule?.requiredAction === "ANONYMIZE" ||
      rule?.requiredAction === "RETAIN" ||
      raw?.integration.defaultPolicy === "ANONYMIZE_RETAIN"
    ) {
      policyAction = "ANONYMIZE_RETAIN";
      needsApproval = Boolean(rule?.requiresApproval || forceHoldChaos);
      anonymizeRetain++;
    } else if (raw?.integration.defaultPolicy === "HOLD_BLOCKED") {
      policyAction = "HOLD_BLOCKED";
      needsApproval = true;
      holdBlocked++;
    } else {
      policyAction = "ERASE";
      erase++;
    }

    if (needsApproval) requiresHitlApproval = true;

    evaluatedPending.push({
      node,
      dataCategory: entity?.dataCategory ?? "USER_PROFILE",
      policyAction,
      needsApproval,
      hasLegalHold,
      legalHoldReason: entity?.legalHoldReason,
    });
  }

  const explanations = await reasoning.explainPolicyDecisionsBatch(
    evaluatedPending.map((item) => ({
      entityName: item.node.entityName,
      dataCategory: item.dataCategory,
      action: item.policyAction,
      legalHold: item.hasLegalHold,
    }))
  );

  const evaluatedNodes: DagNode[] = evaluatedPending.map((item) => {
    const rationale = explanations.get(item.node.entityName);
    return {
      ...item.node,
      policyAction: item.policyAction,
      policyReason:
        item.legalHoldReason ??
        rationale?.explanation ??
        `${item.node.entityName}: ${item.policyAction}`,
      requiresApproval: item.needsApproval,
      status: item.needsApproval ? "AWAITING_APPROVAL" : "PENDING",
    };
  });

  const trace = buildTraceEntry({
    prevTraceHash: params.prevTraceHash,
    jobId: params.jobId,
    nodeId: null,
    agentRole: "POLICY_GATEKEEPER",
    toolScope: "READ_ONLY",
    attemptId: `${params.jobId}:policy:1`,
    summary: `Evaluated ${evaluatedNodes.length} node(s): ${erase} erase, ${anonymizeRetain} anonymize/retain, ${holdBlocked} held${requiresHitlApproval ? " (HITL sign-off required)" : ""}`,
    inputHash: sha256Hex({ nodeIds: params.nodes.map((n) => n.id), chaos: params.chaosProfile }),
    outputHash: sha256Hex({ erase, anonymizeRetain, holdBlocked, requiresHitlApproval }),
    latencyMs: Date.now() - start,
  });

  return {
    nodes: evaluatedNodes,
    requiresHitlApproval,
    summary: { erase, anonymizeRetain, holdBlocked },
    trace,
  };
}
