import crypto from "node:crypto";
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { env } from "../config/env.js";
import type { LedgerStore } from "../engine/ledger-store.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";
import {
  createDeveloperApiKey,
  listDeveloperApiKeys,
  revealDeveloperApiKey,
  revokeDeveloperApiKey,
} from "../lib/api-keys.js";
import { cacheGetOrSet } from "../lib/cache.js";

export interface DeveloperApiKey {
  id: string;
  name: string;
  maskedKey: string;
  requests30d: string;
  lastUsed: string;
  createdAt: string;
}

export interface DeveloperWebhook {
  id: string;
  endpoint: string;
  events: string;
  secret: string;
  deliveryRate: string;
  createdAt: string;
}

export interface DeveloperMcpTool {
  id: string;
  name: string;
  isMono: boolean;
  accessLabel: string;
  accessTone: "blue" | "emerald" | "red";
  description: string;
  enabled: boolean;
  locked: boolean;
}

const CreateApiKeySchema = z.object({
  name: z.string().trim().min(1).max(80),
});

const CreateWebhookSchema = z.object({
  endpoint: z.string().trim().url(),
  events: z.string().trim().min(1).max(160).default("job.needs_action, job.certified"),
});

const ToggleToolSchema = z.object({
  enabled: z.boolean(),
});

export function createDevelopersRouter(ledger: LedgerStore): Router {
  const router = Router();

  const webhooks: DeveloperWebhook[] = [];

  const mcpTools: DeveloperMcpTool[] = [
    {
      id: "tool-scan",
      name: "unvector_scan_preview",
      isMono: true,
      accessLabel: "Read-only",
      accessTone: "blue",
      description: "Dry-run discovery and policy check across active connectors.",
      enabled: true,
      locked: false,
    },
    {
      id: "tool-request",
      name: "unvector_request_erasure",
      isMono: true,
      accessLabel: "Trigger",
      accessTone: "emerald",
      description: "Starts the multi-agent erasure pipeline and returns job_id.",
      enabled: true,
      locked: false,
    },
    {
      id: "tool-status",
      name: "unvector_get_job_status",
      isMono: true,
      accessLabel: "Read-only",
      accessTone: "blue",
      description: "Polls progress, quarantined residuals, and pending approvals.",
      enabled: true,
      locked: false,
    },
    {
      id: "tool-verify",
      name: "unvector_verify_receipt",
      isMono: true,
      accessLabel: "Read-only",
      accessTone: "blue",
      description: "Verifies SHA-256 chain and returns Ed25519 receipt if unlocked.",
      enabled: true,
      locked: false,
    },
    {
      id: "tool-human",
      name: "Force compact & DPO approvals",
      isMono: false,
      accessLabel: "Human-only",
      accessTone: "red",
      description: "Locked to operators in the UnVector console. Agents cannot bypass.",
      enabled: false,
      locked: true,
    },
  ];

  router.get("/overview", async (_req: Request, res: Response) => {
    const [jobs, apiKeys] = await Promise.all([
      cacheGetOrSet(
        `jobs:list:${DEFAULT_WORKSPACE_ID}`,
        120,
        () => ledger.listJobs(DEFAULT_WORKSPACE_ID)
      ),
      listDeveloperApiKeys(DEFAULT_WORKSPACE_ID),
    ]);
    const apiJobs = jobs.filter((j) => j.origin === "API");
    const mcpJobs = jobs.filter((j) => j.origin === "MCP");
    const certifiedCount = jobs.filter((j) => j.state === "CERTIFIED").length;
    const blockedCount = jobs.filter(
      (j) => j.state === "POLICY_GATED" || j.state === "QUARANTINED"
    ).length;

    res.json({
      liveStats: {
        totalJobs: jobs.length,
        apiJobs: apiJobs.length,
        mcpJobs: mcpJobs.length,
        certifiedCount,
        blockedCount,
      },
      apiKeys,
      webhooks,
      mcpTools,
    });
  });

  router.post("/api-keys", async (req: Request, res: Response) => {
    const parsed = CreateApiKeySchema.parse(req.body);
    const { apiKey, rawKey } = await createDeveloperApiKey(
      DEFAULT_WORKSPACE_ID,
      parsed.name
    );
    res.status(201).json({ apiKey, rawKey });
  });

  router.get("/api-keys/:id/reveal", async (req: Request, res: Response) => {
    const rawKey = await revealDeveloperApiKey(
      DEFAULT_WORKSPACE_ID,
      String(req.params.id)
    );
    if (!rawKey) {
      res.status(404).json({
        error: "API_KEY_NOT_REVEALABLE",
        message: "API key not found or was created before key recovery was enabled.",
      });
      return;
    }
    res.json({ rawKey });
  });

  router.delete("/api-keys/:id", async (req: Request, res: Response) => {
    const ok = await revokeDeveloperApiKey(
      DEFAULT_WORKSPACE_ID,
      String(req.params.id)
    );
    if (!ok) {
      res.status(404).json({ error: "API_KEY_NOT_FOUND" });
      return;
    }
    res.status(204).send();
  });

  router.post("/webhooks", (req: Request, res: Response) => {
    const parsed = CreateWebhookSchema.parse(req.body);
    const suffix = crypto.randomBytes(2).toString("hex");
    const entry: DeveloperWebhook = {
      id: `wh-${crypto.randomUUID().slice(0, 8)}`,
      endpoint: parsed.endpoint,
      events: parsed.events,
      secret: `whsec_••••${suffix}`,
      deliveryRate: "100%",
      createdAt: new Date().toISOString(),
    };
    webhooks.unshift(entry);
    res.status(201).json({ webhook: entry });
  });

  router.delete("/webhooks/:id", (req: Request, res: Response) => {
    const idx = webhooks.findIndex((w) => w.id === req.params.id);
    if (idx === -1) {
      res.status(404).json({ error: "WEBHOOK_NOT_FOUND" });
      return;
    }
    webhooks.splice(idx, 1);
    res.status(204).send();
  });

  router.post("/webhooks/:id/test", async (req: Request, res: Response) => {
    const webhook = webhooks.find((w) => w.id === req.params.id);
    if (!webhook) {
      res.status(404).json({ error: "WEBHOOK_NOT_FOUND" });
      return;
    }

    const payload = JSON.stringify({
      event: "webhook.ping",
      timestamp: new Date().toISOString(),
      workspace: "Acme Corp.",
    });
    const signature = crypto
      .createHmac("sha256", env.UNVECTOR_WEBHOOK_SECRET)
      .update(payload)
      .digest("hex");

    const startedAt = Date.now();
    try {
      const response = await fetch(webhook.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-UnVector-Signature": `sha256=${signature}`,
        },
        body: payload,
        signal: AbortSignal.timeout(4000),
      });
      res.json({
        delivered: response.ok,
        statusCode: response.status,
        latencyMs: Date.now() - startedAt,
      });
    } catch {
      res.json({
        delivered: false,
        statusCode: null,
        latencyMs: Date.now() - startedAt,
      });
    }
  });

  router.patch("/mcp-tools/:id", (req: Request, res: Response) => {
    const parsed = ToggleToolSchema.parse(req.body);
    const tool = mcpTools.find((t) => t.id === req.params.id);
    if (!tool) {
      res.status(404).json({ error: "MCP_TOOL_NOT_FOUND" });
      return;
    }
    if (tool.locked) {
      res.status(403).json({
        error: "HUMAN_ONLY_LOCKED",
        message: "Human-gated DPO actions cannot be delegated to MCP agents.",
      });
      return;
    }
    tool.enabled = parsed.enabled;
    res.json({ tool });
  });

  return router;
}
