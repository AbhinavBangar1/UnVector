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
}

export const DEFAULT_POLICY_RULES: PolicyRuleRecord[] = [
  { ruleId: "rule_01", dataCategory: "USER_PROFILE", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false },
  { ruleId: "rule_02", dataCategory: "SECONDARY_IDENTIFIER", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false },
  { ruleId: "rule_03", dataCategory: "SEARCH_INDEX_ENTRY", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false },
  { ruleId: "rule_05", dataCategory: "SUPPORT_MESSAGE", conditionText: "Shared conversation context", requiredAction: "REDACT", requiresApproval: false },
  { ruleId: "rule_06", dataCategory: "SUPPORT_ATTACHMENT", conditionText: "Subject-only attachment", requiredAction: "DELETE", requiresApproval: false },
  { ruleId: "rule_07", dataCategory: "ANALYTICS_PROFILE", conditionText: "User analytics profile", requiredAction: "ANONYMIZE", requiresApproval: false },
  { ruleId: "rule_10", dataCategory: "MARKETING_PROFILE", conditionText: "Always", requiredAction: "DELETE", requiresApproval: false },
  { ruleId: "rule_11", dataCategory: "EMAIL_DELIVERY_LOG", conditionText: "Log contains email", requiredAction: "REDACT", requiresApproval: false },
  { ruleId: "rule_12", dataCategory: "SECURITY_AUDIT_LOG", conditionText: "Within statutory 7-yr retention", requiredAction: "RETAIN", requiresApproval: true },
  { ruleId: "rule_13", dataCategory: "LEGAL_HOLD_RECORD", conditionText: "Active legal hold or dispute", requiredAction: "RETAIN", requiresApproval: true },
  { ruleId: "rule_15", dataCategory: "ACCOUNT_TOMBSTONE", conditionText: "Preserve stable user_id reference", requiredAction: "REDACT", requiresApproval: false },
];

export async function loadWorkspacePolicyRules(
  workspaceId: string = DEFAULT_WORKSPACE_ID
): Promise<PolicyRuleRecord[]> {
  try {
    const { rows } = await getPool().query<{
      rule_id: string;
      data_category: string;
      condition_text: string;
      required_action: "DELETE" | "REDACT" | "ANONYMIZE" | "RETAIN";
      requires_approval: boolean;
    }>(
      `SELECT rule_id, data_category, condition_text, required_action, requires_approval
       FROM policy_rules WHERE workspace_id = $1`,
      [workspaceId]
    );
    if (rows.length === 0) return DEFAULT_POLICY_RULES;
    return rows.map((r) => ({
      ruleId: r.rule_id,
      dataCategory: r.data_category,
      conditionText: r.condition_text,
      requiredAction: r.required_action,
      requiresApproval: r.requires_approval,
    }));
  } catch {
    return DEFAULT_POLICY_RULES;
  }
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

  const evaluatedNodes: DagNode[] = [];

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

    const rationale = await reasoning.explainPolicyDecision({
      entityName: node.entityName,
      dataCategory: entity?.dataCategory ?? "USER_PROFILE",
      action: policyAction,
      legalHold: hasLegalHold,
    });

    evaluatedNodes.push({
      ...node,
      policyAction,
      policyReason: entity?.legalHoldReason ?? rationale.explanation,
      requiresApproval: needsApproval,
      status: needsApproval ? "AWAITING_APPROVAL" : "PENDING",
    });
  }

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
