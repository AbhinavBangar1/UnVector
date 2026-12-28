import crypto from "node:crypto";
import { PublicErasureRequestSchema } from "@unvector/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { env } from "../config/env.js";
import type { JobSnapshot, LedgerStore } from "../engine/ledger-store.js";
import type { ErasureOrchestrator } from "../engine/orchestrator.js";

export type PublicJobStatus = "COMPLETED" | "NEEDS_ACTION" | "FAILED_CHECK";

/**
 * Constant-time Bearer token middleware protecting `/api/v1/erasure/*`.
 */
export function requireApiKey(req: Request, res: Response, next: NextFunction): void {
  const header = req.header("authorization") ?? "";
  const match = header.match(/^Bearer\s+(.+)$/i);
  const supplied = match?.[1]?.trim() ?? "";

  const expectedBuf = Buffer.from(env.UNVECTOR_API_KEY, "utf8");
  const suppliedBuf = Buffer.from(supplied, "utf8");

  const valid =
    suppliedBuf.length === expectedBuf.length &&
    crypto.timingSafeEqual(suppliedBuf, expectedBuf);

  if (!valid) {
    res.status(401).json({
      error: "UNAUTHORIZED",
      message: "Missing or invalid Bearer API key",
    });
    return;
  }

  next();
}

export function mapPublicStatus(snapshot: JobSnapshot): PublicJobStatus {
  if (snapshot.job.state === "CERTIFIED") return "COMPLETED";
  if (snapshot.job.state === "QUARANTINED") return "FAILED_CHECK";
  return "NEEDS_ACTION";
}

export function summarizeSnapshot(snapshot: JobSnapshot) {
  return {
    total: snapshot.nodes.length,
    deleted: snapshot.nodes.filter((n) => n.status === "VERIFIED_EMPTY").length,
    anonymized: snapshot.nodes.filter((n) => n.status === "RETAINED").length,
    held: snapshot.nodes.filter((n) => n.status === "HELD").length,
    quarantined: snapshot.nodes.filter((n) => n.status === "QUARANTINED").length,
    pending_approvals: snapshot.nodes.filter(
      (n) => n.status === "AWAITING_APPROVAL"
    ).length,
  };
}

export function createV1ErasureRouter(
  orchestrator: ErasureOrchestrator,
  _ledger: LedgerStore
) {
  const router = Router();
  router.use(requireApiKey);

  router.post(
    "/preview",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = PublicErasureRequestSchema.parse(req.body);
        const preview = await orchestrator.previewJob({
          subjectIdentifier: parsed.identifier,
          identifierType: parsed.identifier_type,
          jurisdiction: parsed.jurisdiction,
          chaosProfile: parsed.profile,
          origin: parsed.origin,
        });

        res.json({
          preview: true,
          subject_hash: preview.subjectHash,
          identifier_type: preview.identifierType,
          jurisdiction: preview.jurisdiction,
          discovered_count: preview.discoveredCount,
          summary: {
            erase: preview.summary.erase,
            anonymize_retain: preview.summary.anonymizeRetain,
            hold_blocked: preview.summary.holdBlocked,
          },
          requires_hitl_approval: preview.requiresHitlApproval,
          stores: preview.nodes.map((n) => ({
            store: n.storeType,
            entity: n.entityName,
            record_count: n.recordCount,
            policy_action: n.policyAction,
            requires_approval: n.requiresApproval,
          })),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post("/", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = PublicErasureRequestSchema.parse(req.body);
      const idempotencyKey = req.header("idempotency-key")?.trim() || undefined;

      const snapshot = await orchestrator.startJob({
        subjectIdentifier: parsed.identifier,
        identifierType: parsed.identifier_type,
        jurisdiction: parsed.jurisdiction,
        chaosProfile: parsed.profile,
        origin: parsed.origin,
        idempotencyKey,
        webhookUrl: parsed.webhook_url,
        autoExecute: true,
      });

      const status = mapPublicStatus(snapshot);
      const httpCode = status === "COMPLETED" ? 200 : 202;

      res.status(httpCode).json({
        job_id: snapshot.job.id,
        subject_hash: snapshot.job.subjectHash,
        origin: snapshot.job.origin ?? parsed.origin,
        status,
        summary: summarizeSnapshot(snapshot),
        poll_url: `/api/v1/erasure/${snapshot.job.id}`,
        receipt_url: `/api/v1/erasure/${snapshot.job.id}/receipt`,
      });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
