import crypto from "node:crypto";
import { PublicErasureRequestSchema } from "@unvector/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import { verifyTraceChain } from "../crypto/hash-chain.js";
import { verifySignedReceipt } from "../crypto/receipt-signer.js";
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

export function extractJobBlockers(snapshot: JobSnapshot) {
  const pending_approvals = snapshot.nodes
    .filter((n) => n.status === "AWAITING_APPROVAL")
    .map((n) => ({
      node_id: n.id,
      store: n.storeType,
      entity: n.entityName,
      policy_action: n.policyAction,
      reason: n.policyReason,
    }));

  const quarantined_items = snapshot.quarantineItems
    .filter((q) => q.resolvedAt === null)
    .map((q) => ({
      id: q.id,
      node_id: q.nodeId,
      store: q.storeType,
      entity: q.entityName,
      failure_code: q.failureCode,
      score: q.similarityScore,
      residual_count: q.residualCount,
      diagnostic: q.diagnosticSummary,
    }));

  return { pending_approvals, quarantined_items };
}

export function createV1ErasureRouter(
  orchestrator: ErasureOrchestrator,
  ledger: LedgerStore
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

  router.get("/:id", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const snapshot = await ledger.getJobSnapshot(id);
      if (!snapshot) {
        res.status(404).json({ error: "JOB_NOT_FOUND" });
        return;
      }

      const status = mapPublicStatus(snapshot);
      const chain = verifyTraceChain(snapshot.traces);
      const { pending_approvals, quarantined_items } = extractJobBlockers(snapshot);
      const certificate_unlocked =
        snapshot.job.state === "CERTIFIED" && snapshot.receipt !== null;

      res.json({
        job_id: snapshot.job.id,
        subject_hash: snapshot.job.subjectHash,
        origin: snapshot.job.origin ?? "UI",
        status,
        sources_scanned: new Set(snapshot.nodes.map((n) => n.storeType)).size,
        deleted_count: snapshot.nodes.filter(
          (n) => n.status === "VERIFIED_EMPTY"
        ).length,
        pending_approvals,
        quarantined_items,
        hash_chain_intact: chain.valid,
        certificate_unlocked,
      });
    } catch (err) {
      next(err);
    }
  });

  router.get(
    "/:id/receipt",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const snapshot = await ledger.getJobSnapshot(id);
        if (!snapshot) {
          res.status(404).json({ error: "JOB_NOT_FOUND" });
          return;
        }

        if (snapshot.job.state !== "CERTIFIED" || !snapshot.receipt) {
          const { pending_approvals, quarantined_items } =
            extractJobBlockers(snapshot);
          res.status(409).json({
            error: "CERTIFICATE_LOCKED",
            status: mapPublicStatus(snapshot),
            pending_approvals,
            quarantined_items,
          });
          return;
        }

        const chain = verifyTraceChain(snapshot.traces);
        const signatureValid = verifySignedReceipt(snapshot.receipt);

        res.json({
          job_id: snapshot.job.id,
          subject_hash: snapshot.job.subjectHash,
          origin: snapshot.job.origin ?? "UI",
          receipt: snapshot.receipt,
          chain_valid: chain.valid,
          signature_valid: signatureValid,
          traces: snapshot.traces,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
