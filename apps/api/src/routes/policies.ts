import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  createWorkspacePolicyRule,
  listWorkspacePolicyRules,
  updateWorkspacePolicyRule,
} from "../agents/policy.agent.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";
import { cacheGetOrSet, cacheInvalidate } from "../lib/cache.js";

const CreatePolicyRuleSchema = z.object({
  ruleId: z.string().min(2).max(40).optional(),
  dataCategory: z.string().min(2).max(80),
  conditionText: z.string().min(2).max(300),
  requiredAction: z.enum(["DELETE", "REDACT", "ANONYMIZE", "RETAIN"]),
  requiresApproval: z.boolean().default(false),
  legalBasis: z.string().min(2).max(160).default("GDPR Art. 17(1)"),
  isActive: z.boolean().default(true),
});

const UpdatePolicyRuleSchema = CreatePolicyRuleSchema.omit({ ruleId: true }).partial();

export const policiesRouter = Router();

policiesRouter.get(
  "/",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const workspaceId =
        typeof req.query.workspaceId === "string"
          ? req.query.workspaceId
          : DEFAULT_WORKSPACE_ID;

      const allRules = await cacheGetOrSet(
        `policies:all:${workspaceId}`,
        60,
        () => listWorkspacePolicyRules(workspaceId)
      );
      const search =
        typeof req.query.search === "string" ? req.query.search.trim().toLowerCase() : "";
      const actionFilter =
        typeof req.query.action === "string" ? req.query.action.trim().toUpperCase() : "";

      const filtered = allRules.filter((rule) => {
        if (actionFilter && actionFilter !== "ALL") {
          if (actionFilter === "ERASE" && rule.requiredAction !== "DELETE") return false;
          if (
            actionFilter === "ANONYMIZE_RETAIN" &&
            rule.requiredAction !== "ANONYMIZE" &&
            rule.requiredAction !== "REDACT"
          ) {
            return false;
          }
          if (actionFilter === "HOLD_BLOCKED" && rule.requiredAction !== "RETAIN") return false;
        }
        if (search) {
          const hay = `${rule.ruleId} ${rule.dataCategory} ${rule.conditionText} ${rule.legalBasis}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }
        return true;
      });

      res.json({
        rules: filtered,
        counts: {
          total: allRules.length,
          active: allRules.filter((r) => r.isActive).length,
          erase: allRules.filter((r) => r.requiredAction === "DELETE").length,
          anonymizeRetain: allRules.filter(
            (r) => r.requiredAction === "ANONYMIZE" || r.requiredAction === "REDACT"
          ).length,
          holdBlocked: allRules.filter((r) => r.requiredAction === "RETAIN").length,
        },
      });
    } catch (err) {
      next(err);
    }
  }
);

policiesRouter.post(
  "/",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const workspaceId =
        typeof req.query.workspaceId === "string"
          ? req.query.workspaceId
          : DEFAULT_WORKSPACE_ID;
      const parsed = CreatePolicyRuleSchema.parse(req.body);
      const created = await createWorkspacePolicyRule(parsed, workspaceId);
      await cacheInvalidate(`policies:all:${workspaceId}`);
      res.status(201).json({ rule: created });
    } catch (err) {
      next(err);
    }
  }
);

policiesRouter.patch(
  "/:ruleId",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const ruleId = z.string().min(2).max(40).parse(req.params.ruleId);
      const workspaceId =
        typeof req.query.workspaceId === "string"
          ? req.query.workspaceId
          : DEFAULT_WORKSPACE_ID;
      const patch = UpdatePolicyRuleSchema.parse(req.body);
      const updated = await updateWorkspacePolicyRule(ruleId, patch, workspaceId);
      if (!updated) {
        res.status(404).json({ error: "POLICY_RULE_NOT_FOUND" });
        return;
      }
      await cacheInvalidate(`policies:all:${workspaceId}`);
      res.json({ rule: updated });
    } catch (err) {
      next(err);
    }
  }
);
