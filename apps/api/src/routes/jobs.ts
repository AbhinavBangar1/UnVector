import { DsarRequestSchema } from "@unvector/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { verifySignedReceipt } from "../crypto/receipt-signer.js";
import { verifyTraceChain } from "../crypto/hash-chain.js";
import type { LedgerStore } from "../engine/ledger-store.js";
import type { ErasureOrchestrator } from "../engine/orchestrator.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";
import {
  cacheGetOrSet,
  cacheInvalidate,
  cacheInvalidatePrefix,
} from "../lib/cache.js";
import { renderCertificatePdf } from "../pdf/certificate.js";

const ApproveSchema = z.object({
  approverIdentifier: z.string().min(3).max(320),
  approveNodeIds: z.array(z.string().uuid()).optional(),
  overrideHolds: z.boolean().default(false),
});

const RetrySchema = z.object({
  resolutionNote: z
    .string()
    .min(2)
    .max(500)
    .default("Operator triggered manual retry purge"),
  overrideChaos: z.boolean().default(true),
});

export function createJobsRouter(
  orchestrator: ErasureOrchestrator,
  ledger: LedgerStore
) {
  const router = Router();

  router.get("/", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const workspaceId =
        typeof req.query.workspaceId === "string"
          ? req.query.workspaceId
          : DEFAULT_WORKSPACE_ID;
      const jobs = await cacheGetOrSet(
        `jobs:list:${workspaceId}`,
        30,
        () => ledger.listJobs(workspaceId)
      );
      const summary = {
        total: jobs.length,
        certified: jobs.filter((j) => j.state === "CERTIFIED").length,
        needsApproval: jobs.filter((j) => j.state === "POLICY_GATED").length,
        quarantined: jobs.filter((j) => j.state === "QUARANTINED").length,
      };
      res.json({ jobs, summary });
    } catch (err) {
      await cacheInvalidatePrefix("jobs:list:");
      next(err);
    }
  });

  router.post(
    "/preview",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const preview = await orchestrator.previewJob(req.body);
        res.json(preview);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/reset-demo",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const workspaceId =
          typeof req.query.workspaceId === "string"
            ? req.query.workspaceId
            : DEFAULT_WORKSPACE_ID;
        const result = await orchestrator.resetWorkspaceDemoData(workspaceId);
        await cacheInvalidatePrefix("jobs:list:");
        await cacheInvalidatePrefix("jobs:snap:");
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post("/", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = DsarRequestSchema.parse(req.body);
      const snapshot = await orchestrator.startJob(parsed);
      await cacheInvalidatePrefix("jobs:list:");
      res.status(201).json(snapshot);
    } catch (err) {
      await cacheInvalidatePrefix("jobs:list:");
      next(err);
    }
  });

  router.get(
    "/:id",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const snapshot = await cacheGetOrSet(
          `jobs:snap:${id}`,
          30,
          () => ledger.getJobSnapshot(id)
        );
        if (!snapshot) {
          await cacheInvalidate(`jobs:snap:${id}`);
          res.status(404).json({ error: "JOB_NOT_FOUND" });
          return;
        }
        res.json(snapshot);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:id/approve",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const body = ApproveSchema.parse(req.body);
        const snapshot = await orchestrator.approveAndResumeJob({
          jobId: id,
          approverIdentifier: body.approverIdentifier,
          approveNodeIds: body.approveNodeIds,
          overrideHolds: body.overrideHolds,
        });
        await cacheInvalidatePrefix("jobs:list:");
        await cacheInvalidate(`jobs:snap:${id}`);
        res.json(snapshot);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:id/retry/:nodeId",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const nodeId = z.string().uuid().parse(req.params.nodeId);
        const body = RetrySchema.parse(req.body ?? {});
        const snapshot = await orchestrator.retryNodeAndVerify({
          jobId: id,
          nodeId,
          resolutionNote: body.resolutionNote,
          overrideChaos: body.overrideChaos,
        });
        await cacheInvalidatePrefix("jobs:list:");
        await cacheInvalidate(`jobs:snap:${id}`);
        res.json(snapshot);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    "/:id/verify-chain",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const snapshot = await cacheGetOrSet(
          `jobs:snap:${id}`,
          30,
          () => ledger.getJobSnapshot(id)
        );
        if (!snapshot) {
          await cacheInvalidate(`jobs:snap:${id}`);
          res.status(404).json({ error: "JOB_NOT_FOUND" });
          return;
        }
        const chain = verifyTraceChain(snapshot.traces);
        const signatureValid = snapshot.receipt
          ? verifySignedReceipt(snapshot.receipt)
          : false;

        res.json({
          jobId: id,
          chainValid: chain.valid,
          totalLinks: chain.totalLinks,
          brokenAtIndex: chain.brokenAtIndex,
          merkleRoot: chain.merkleRoot,
          signatureValid,
          reason: chain.reason ?? null,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/:id/receipt",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const snapshot = await cacheGetOrSet(
          `jobs:snap:${id}`,
          30,
          () => ledger.getJobSnapshot(id)
        );
        if (!snapshot) {
          await cacheInvalidate(`jobs:snap:${id}`);
          res.status(404).json({ error: "JOB_NOT_FOUND" });
          return;
        }
        if (snapshot.job.state !== "CERTIFIED" || !snapshot.receipt) {
          res.status(409).json({
            error: "RECEIPT_NOT_READY",
            state: snapshot.job.state,
            message: "Resolve approvals or failed verifications before exporting receipt",
          });
          return;
        }

        const chain = verifyTraceChain(snapshot.traces);
        const signatureValid = verifySignedReceipt(snapshot.receipt);

        res.json({
          receipt: snapshot.receipt,
          chainValid: chain.valid,
          signatureValid,
          traces: snapshot.traces,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    "/:id/certificate.pdf",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const id = z.string().uuid().parse(req.params.id);
        const snapshot = await cacheGetOrSet(
          `jobs:snap:${id}`,
          30,
          () => ledger.getJobSnapshot(id)
        );
        if (!snapshot) {
          await cacheInvalidate(`jobs:snap:${id}`);
          res.status(404).json({ error: "JOB_NOT_FOUND" });
          return;
        }
        if (snapshot.job.state !== "CERTIFIED" || !snapshot.receipt) {
          res.status(409).json({
            error: "RECEIPT_NOT_READY",
            state: snapshot.job.state,
            message: "Certificate PDF is only issued once job reaches CERTIFIED",
          });
          return;
        }

        const pdfBuffer = await renderCertificatePdf(snapshot);
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader(
          "Content-Disposition",
          `attachment; filename="unvector-certificate-${id}.pdf"`
        );
        res.send(pdfBuffer);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
