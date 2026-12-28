import crypto from "node:crypto";
import cors from "cors";
import express, { type NextFunction, type Request, type Response } from "express";
import helmet from "helmet";
import { ZodError } from "zod";
import { env } from "./config/env.js";
import { PostgresLedgerStore, type LedgerStore } from "./engine/ledger-store.js";
import { ErasureOrchestrator } from "./engine/orchestrator.js";
import {
  InMemoryWorkspaceStore,
  PostgresWorkspaceStore,
  type WorkspaceStore,
} from "./engine/workspace-store.js";
import { logger, redactPiiText } from "./lib/logger.js";
import { requireConsoleAuth } from "./lib/console-auth.js";
import { benchmarksRouter } from "./routes/benchmarks.js";
import { createDevelopersRouter } from "./routes/developers.js";
import { integrationsRouter } from "./routes/integrations.js";
import { createJobsRouter } from "./routes/jobs.js";
import { keysRouter } from "./routes/keys.js";
import { policiesRouter } from "./routes/policies.js";
import { createV1ErasureRouter } from "./routes/v1-erasure.js";
import { createWebhooksRouter } from "./routes/webhooks.js";
import { createWorkspacesRouter } from "./routes/workspaces.js";

export interface AppDependencies {
  ledger?: LedgerStore;
  orchestrator?: ErasureOrchestrator;
  workspaceStore?: WorkspaceStore;
}

export function createApp(deps: AppDependencies = {}) {
  const app = express();
  const ledger = deps.ledger ?? new PostgresLedgerStore();
  const orchestrator =
    deps.orchestrator ?? new ErasureOrchestrator({ ledger });
  const workspaceStore =
    deps.workspaceStore ??
    (env.DATABASE_URL ? new PostgresWorkspaceStore() : new InMemoryWorkspaceStore());

  app.use(helmet());
  app.use(
    cors({
      origin: env.CORS_ORIGIN.split(",").map((o) =>
        o.trim().replace(/\/+$/, "")
      ),
      credentials: true,
    })
  );
  app.use(express.json({ limit: "1mb" }));

  // Attach request correlation ID and emit zero-PII access telemetry
  app.use((req: Request, res: Response, next: NextFunction) => {
    const requestId = req.header("x-request-id") ?? crypto.randomUUID();
    res.setHeader("x-request-id", requestId);
    const start = Date.now();
    res.on("finish", () => {
      logger.info({
        requestId,
        method: req.method,
        path: req.path,
        status: res.statusCode,
        latencyMs: Date.now() - start,
      });
    });
    next();
  });

  app.get("/health", (_req: Request, res: Response) => {
    res.json({
      status: "ok",
      service: "unvector-api",
      pepperVersion: env.UNVECTOR_PEPPER_VERSION,
      reasoningMode: env.REASONING_MODE,
      timestamp: new Date().toISOString(),
    });
  });

  app.use("/api/integrations", requireConsoleAuth, integrationsRouter);
  app.use("/api/jobs", requireConsoleAuth, createJobsRouter(orchestrator, ledger));
  app.use("/api/v1/erasure", createV1ErasureRouter(orchestrator, ledger));
  app.use("/api/policies", requireConsoleAuth, policiesRouter);
  app.use("/api/keys", requireConsoleAuth, keysRouter);
  app.use("/api/developers", requireConsoleAuth, createDevelopersRouter(ledger));
  app.use("/api/workspaces", createWorkspacesRouter(workspaceStore));
  app.use("/api/webhooks", requireConsoleAuth, createWebhooksRouter(ledger));
  app.use("/api/benchmarks", requireConsoleAuth, benchmarksRouter);

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: "VALIDATION_ERROR",
        issues: err.issues.map((i) => ({
          path: i.path.join("."),
          message: i.message,
        })),
      });
      return;
    }

    const message =
      err instanceof Error ? redactPiiText(err.message) : "Internal server error";
    logger.error({ err: message }, "Unhandled API error");
    res.status(500).json({
      error: "INTERNAL_ERROR",
      message,
    });
  });

  return app;
}
