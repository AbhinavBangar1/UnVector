import { IntegrationInputSchema } from "@unvector/shared";
import { Router, type NextFunction, type Request, type Response } from "express";
import { z } from "zod";
import {
  cacheGetOrSet,
  cacheInvalidatePrefix,
} from "../lib/cache.js";
import {
  createIntegration,
  DEFAULT_WORKSPACE_ID,
  deleteIntegration,
  listIntegrations,
  testAndRecordIntegration,
  updateIntegration,
} from "../integrations/registry.js";

const UpdateIntegrationSchema = IntegrationInputSchema.partial().extend({
  status: z.enum(["CONNECTED", "ERROR", "DISABLED"]).optional(),
});

export const integrationsRouter = Router();

integrationsRouter.get(
  "/",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const workspaceId =
        typeof req.query.workspaceId === "string"
          ? req.query.workspaceId
          : DEFAULT_WORKSPACE_ID;
      const items = await cacheGetOrSet(
        `integrations:list:${workspaceId}`,
        60,
        () => listIntegrations(workspaceId)
      );
      res.json({ integrations: items });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  "/",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const parsed = IntegrationInputSchema.parse(req.body);
      const workspaceId =
        typeof req.query.workspaceId === "string"
          ? req.query.workspaceId
          : DEFAULT_WORKSPACE_ID;
      const created = await createIntegration(parsed, workspaceId);
      await cacheInvalidatePrefix("integrations:list:");
      res.status(201).json({ integration: created });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.patch(
  "/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const parsed = UpdateIntegrationSchema.parse(req.body);
      const updated = await updateIntegration(id, parsed);
      if (!updated) {
        res.status(404).json({ error: "INTEGRATION_NOT_FOUND" });
        return;
      }
      await cacheInvalidatePrefix("integrations:list:");
      res.json({ integration: updated });
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.delete(
  "/:id",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const deleted = await deleteIntegration(id);
      if (!deleted) {
        res.status(404).json({ error: "INTEGRATION_NOT_FOUND" });
        return;
      }
      await cacheInvalidatePrefix("integrations:list:");
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  }
);

integrationsRouter.post(
  "/:id/test",
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const id = z.string().uuid().parse(req.params.id);
      const result = await testAndRecordIntegration(id);
      if (!result) {
        res.status(404).json({ error: "INTEGRATION_NOT_FOUND" });
        return;
      }
      await cacheInvalidatePrefix("integrations:list:");
      res.json(result);
    } catch (err) {
      next(err);
    }
  }
);
