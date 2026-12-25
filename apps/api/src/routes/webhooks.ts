import { ConnectorTypeSchema } from "@unvector/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import { sha256Hex } from "../crypto/subject-hasher.js";
import type { LedgerStore } from "../engine/ledger-store.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";

const WebhookGuardCheckSchema = z.object({
  workspaceId: z.string().uuid().optional(),
  storeType: ConnectorTypeSchema,
  externalId: z.string().min(1).max(200),
});

export function createWebhooksRouter(ledger: LedgerStore) {
  const router = Router();

  /**
   * Checks whether an incoming delayed webhook (e.g. Stripe customer.updated)
   * belongs to a recently erased subject and must be blocked from re-populating data.
   */
  router.post(
    "/guard-check",
    async (req: Request, res: Response, next: NextFunction) => {
      try {
        const parsed = WebhookGuardCheckSchema.parse(req.body);
        const workspaceId = parsed.workspaceId ?? DEFAULT_WORKSPACE_ID;
        const externalIdHash = sha256Hex(parsed.externalId);
        const blocked = await ledger.isWebhookGuarded(
          workspaceId,
          parsed.storeType,
          externalIdHash
        );

        res.json({
          allowed: !blocked,
          blockedByTombstone: blocked,
          storeType: parsed.storeType,
          externalIdHash,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
