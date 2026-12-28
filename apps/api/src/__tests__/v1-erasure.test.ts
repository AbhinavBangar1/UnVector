import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import type { ConnectorAdapter } from "../connectors/types.js";
import { asReadOnlyAdapter } from "../connectors/types.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";
import { signWebhookPayload } from "../lib/webhook-notifier.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

function buildTestHarness(options?: {
  withLegalHold?: boolean;
  withVectorResidual?: boolean;
}) {
  const ledger = new InMemoryLedgerStore();
  let discoveryCount = 0;
  let mutationCount = 0;

  const stripeAdapter: ConnectorAdapter = {
    connectorType: "STRIPE",
    async discover() {
      discoveryCount += 1;
      const items = [
        {
          entityName: "stripe_customers",
          dataCategory: "USER_PROFILE",
          recordCount: 2,
          dependsOnEntities: [],
          legalHoldDetected: false,
          statutoryRetentionDetected: false,
        },
      ];
      if (options?.withLegalHold) {
        items.push({
          entityName: "stripe_disputes",
          dataCategory: "LEGAL_HOLD_RECORD",
          recordCount: 1,
          dependsOnEntities: [],
          legalHoldDetected: true,
          statutoryRetentionDetected: false,
        });
      }
      return items;
    },
    async executeMutation() {
      mutationCount += 1;
      return {
        mutatedCount: 1,
        actionApplied: "ERASE",
        summary: "Deleted Stripe customer record",
        externalIdHash: sha256Hex("cus_v1_001"),
      };
    },
    async verifyAbsent() {
      return {
        verifiedEmpty: true,
        residualCount: 0,
        diagnosticSummary: "stripe_customers: verified empty",
      };
    },
  };

  const vectorAdapter: ConnectorAdapter = {
    connectorType: "UPSTASH_VECTOR",
    async discover() {
      return [
        {
          entityName: "rag_chunks",
          dataCategory: "SEARCH_INDEX_ENTRY",
          recordCount: 3,
          dependsOnEntities: [],
          legalHoldDetected: false,
          statutoryRetentionDetected: false,
        },
      ];
    },
    async executeMutation() {
      mutationCount += 1;
      return {
        mutatedCount: 3,
        actionApplied: "ERASE",
        summary: "Upstash Vector delete acknowledged HTTP 200 OK",
      };
    },
    async verifyAbsent() {
      if (options?.withVectorResidual) {
        return {
          verifiedEmpty: false,
          residualCount: 1,
          similarityScore: 0.914,
          diagnosticSummary:
            "Cosine similarity probe (score 0.914) matched residual chunk_03 in unmerged segment",
        };
      }
      return {
        verifiedEmpty: true,
        residualCount: 0,
        diagnosticSummary: "rag_chunks: verified empty",
      };
    },
  };

  const integrations: DecryptedIntegration[] = [
    {
      id: "55555555-5555-5555-5555-555555555555",
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: "Stripe Billing",
      connectorType: "STRIPE",
      endpoint: "https://api.stripe.com",
      lookupKey: "email",
      defaultPolicy: "ERASE",
      credentialKeys: [],
      credentials: {},
      metadata: {},
      status: "CONNECTED",
      lastLatencyMs: 12,
      lastTestedAt: null,
      createdAt: new Date().toISOString(),
    },
  ];

  if (options?.withVectorResidual) {
    integrations.push({
      id: "66666666-6666-6666-6666-666666666666",
      workspaceId: DEFAULT_WORKSPACE_ID,
      name: "Upstash Vector",
      connectorType: "UPSTASH_VECTOR",
      endpoint: "https://vector.upstash.io",
      lookupKey: "subject_hash",
      defaultPolicy: "ERASE",
      credentialKeys: [],
      credentials: {},
      metadata: {},
      status: "CONNECTED",
      lastLatencyMs: 15,
      lastTestedAt: null,
      createdAt: new Date().toISOString(),
    });
  }

  const adapterByType = (type: string) =>
    type === "UPSTASH_VECTOR" ? vectorAdapter : stripeAdapter;

  const orchestrator = new ErasureOrchestrator({
    ledger,
    loadIntegrations: async () => integrations,
    getReadOnlyAdapter: (type) => asReadOnlyAdapter(adapterByType(type)),
    getWriteAdapter: (type) => adapterByType(type),
    pollDelayMs: 1,
  });

  const app = createApp({ ledger, orchestrator });
  return {
    app,
    ledger,
    getDiscoveryCount: () => discoveryCount,
    getMutationCount: () => mutationCount,
  };
}

describe("Public REST API /api/v1/erasure", () => {
  it("rejects missing or invalid Bearer API keys with 401", async () => {
    const { app } = buildTestHarness();

    const noAuth = await request(app).post("/api/v1/erasure").send({
      identifier_type: "EMAIL",
      identifier: "alice@example.test",
    });
    expect(noAuth.status).toBe(401);
    expect(noAuth.body.error).toBe("UNAUTHORIZED");

    const badAuth = await request(app)
      .post("/api/v1/erasure")
      .set("Authorization", "Bearer wrong_key_12345")
      .send({
        identifier_type: "EMAIL",
        identifier: "alice@example.test",
      });
    expect(badAuth.status).toBe(401);
  });

  it("triggers erasure via POST /api/v1/erasure, returns zero PII, and honors Idempotency-Key", async () => {
    const { app, getDiscoveryCount } = buildTestHarness();
    const email = "alice.v1.secret@example.test";

    const first = await request(app)
      .post("/api/v1/erasure")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .set("Idempotency-Key", "req-idem-001")
      .send({
        identifier_type: "EMAIL",
        identifier: email,
        jurisdiction: "GDPR_ART_17",
      });

    expect(first.status).toBe(200);
    expect(first.body.job_id).toBeTypeOf("string");
    expect(first.body.subject_hash).toMatch(/^v1:[0-9a-f]{64}$/);
    expect(first.body.origin).toBe("API");
    expect(first.body.status).toBe("COMPLETED");
    expect(first.body.poll_url).toBe(`/api/v1/erasure/${first.body.job_id}`);
    expect(first.body.receipt_url).toBe(`/api/v1/erasure/${first.body.job_id}/receipt`);
    expect(JSON.stringify(first.body)).not.toContain(email);
    expect(getDiscoveryCount()).toBe(1);

    const replay = await request(app)
      .post("/api/v1/erasure")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .set("Idempotency-Key", "req-idem-001")
      .send({
        identifier_type: "EMAIL",
        identifier: email,
        jurisdiction: "GDPR_ART_17",
      });

    expect(replay.status).toBe(200);
    expect(replay.body.job_id).toBe(first.body.job_id);
    expect(getDiscoveryCount()).toBe(1);
  });

  it("runs dry-run POST /api/v1/erasure/preview without persisting jobs or mutating stores", async () => {
    const { app, ledger, getDiscoveryCount, getMutationCount } = buildTestHarness();
    const rawEmail = "preview.zero.pii@example.test";

    const res = await request(app)
      .post("/api/v1/erasure/preview")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "EMAIL",
        identifier: rawEmail,
        jurisdiction: "CCPA_DELETE",
      });

    expect(res.status).toBe(200);
    expect(res.body.preview).toBe(true);
    expect(res.body.subject_hash).toMatch(/^v1:[0-9a-f]{64}$/);
    expect(res.body.discovered_count).toBe(2);
    expect(res.body.summary).toEqual({
      erase: 1,
      anonymize_retain: 0,
      hold_blocked: 0,
    });
    expect(res.body.requires_hitl_approval).toBe(false);
    expect(res.body.stores).toEqual([
      {
        store: "STRIPE",
        entity: "stripe_customers",
        record_count: 2,
        policy_action: "ERASE",
        requires_approval: false,
      },
    ]);
    expect(JSON.stringify(res.body)).not.toContain(rawEmail);
    expect(getDiscoveryCount()).toBe(1);
    expect(getMutationCount()).toBe(0);
    expect(await ledger.listJobs(DEFAULT_WORKSPACE_ID)).toHaveLength(0);
  });

  it("flags legal holds and HITL approval in preview without mutating stores", async () => {
    const { app, getMutationCount } = buildTestHarness({ withLegalHold: true });

    const res = await request(app)
      .post("/api/v1/erasure/preview")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "USER_ID",
        identifier: "usr_legal_hold_01",
        profile: "TAX_RETENTION_AND_LEGAL_HOLD",
      });

    expect(res.status).toBe(200);
    expect(res.body.summary.hold_blocked).toBeGreaterThanOrEqual(1);
    expect(res.body.requires_hitl_approval).toBe(true);
    expect(getMutationCount()).toBe(0);
  });

  it("rejects unauthorized or malformed requests on /api/v1/erasure/preview", async () => {
    const { app } = buildTestHarness();

    const unauth = await request(app).post("/api/v1/erasure/preview").send({
      identifier_type: "EMAIL",
      identifier: "nobody@example.test",
    });
    expect(unauth.status).toBe(401);

    const badBody = await request(app)
      .post("/api/v1/erasure/preview")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "INVALID_TYPE",
        identifier: "x",
      });
    expect(badBody.status).toBe(400);
    expect(badBody.body.error).toBe("VALIDATION_ERROR");
  });

  it("polls COMPLETED, NEEDS_ACTION, and FAILED_CHECK states via GET /api/v1/erasure/:id", async () => {
    // 1. Completed job
    const clean = buildTestHarness();
    const cleanCreate = await request(clean.app)
      .post("/api/v1/erasure")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "EMAIL",
        identifier: "clean.poll@example.test",
        origin: "MCP",
      });
    const cleanStatus = await request(clean.app)
      .get(`/api/v1/erasure/${cleanCreate.body.job_id}`)
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);

    expect(cleanStatus.status).toBe(200);
    expect(cleanStatus.body).toMatchObject({
      job_id: cleanCreate.body.job_id,
      origin: "MCP",
      status: "COMPLETED",
      sources_scanned: 1,
      deleted_count: 1,
      pending_approvals: [],
      quarantined_items: [],
      hash_chain_intact: true,
      certificate_unlocked: true,
    });

    // 2. Legal-hold job -> NEEDS_ACTION with pending_approvals
    const held = buildTestHarness({ withLegalHold: true });
    const heldCreate = await request(held.app)
      .post("/api/v1/erasure")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "USER_ID",
        identifier: "usr_held_poll",
      });
    const heldStatus = await request(held.app)
      .get(`/api/v1/erasure/${heldCreate.body.job_id}`)
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);

    expect(heldStatus.status).toBe(200);
    expect(heldStatus.body.status).toBe("NEEDS_ACTION");
    expect(heldStatus.body.certificate_unlocked).toBe(false);
    expect(heldStatus.body.pending_approvals).toHaveLength(1);
    expect(heldStatus.body.pending_approvals[0]).toMatchObject({
      store: "STRIPE",
      entity: "stripe_disputes",
      policy_action: "HOLD_BLOCKED",
    });

    // 3. Stale vector residual -> FAILED_CHECK with quarantined_items
    const residual = buildTestHarness({ withVectorResidual: true });
    const resCreate = await request(residual.app)
      .post("/api/v1/erasure")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "EMAIL",
        identifier: "residual.poll@example.test",
        profile: "STALE_VECTOR_RESIDUAL",
      });
    const resStatus = await request(residual.app)
      .get(`/api/v1/erasure/${resCreate.body.job_id}`)
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);

    expect(resStatus.status).toBe(200);
    expect(resStatus.body.status).toBe("FAILED_CHECK");
    expect(resStatus.body.certificate_unlocked).toBe(false);
    expect(resStatus.body.hash_chain_intact).toBe(true);
    expect(resStatus.body.quarantined_items).toHaveLength(1);
    expect(resStatus.body.quarantined_items[0]).toMatchObject({
      store: "UPSTASH_VECTOR",
      entity: "rag_chunks",
      score: 0.914,
      residual_count: 1,
    });
    expect(JSON.stringify(resStatus.body)).not.toContain("residual.poll@example.test");
  });

  it("returns 401, 400, and 404 appropriately on GET /api/v1/erasure/:id", async () => {
    const { app } = buildTestHarness();

    const noAuth = await request(app).get(
      "/api/v1/erasure/00000000-0000-0000-0000-000000000099"
    );
    expect(noAuth.status).toBe(401);

    const badId = await request(app)
      .get("/api/v1/erasure/not-a-valid-uuid")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);
    expect(badId.status).toBe(400);
    expect(badId.body.error).toBe("VALIDATION_ERROR");

    const missing = await request(app)
      .get("/api/v1/erasure/00000000-0000-0000-0000-000000000099")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);
    expect(missing.status).toBe(404);
    expect(missing.body.error).toBe("JOB_NOT_FOUND");
  });

  it("blocks receipt with 409 CERTIFICATE_LOCKED until quarantine is resolved, then serves 200 Ed25519 receipt", async () => {
    let failVector = true;
    const ledger = new InMemoryLedgerStore();

    const vectorAdapter: ConnectorAdapter = {
      connectorType: "UPSTASH_VECTOR",
      async discover() {
        return [
          {
            entityName: "rag_chunks",
            dataCategory: "SEARCH_INDEX_ENTRY",
            recordCount: 2,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation() {
        return {
          mutatedCount: 2,
          actionApplied: "ERASE",
          summary: "Vector delete 200 OK",
        };
      },
      async verifyAbsent() {
        if (failVector) {
          return {
            verifiedEmpty: false,
            residualCount: 1,
            similarityScore: 0.914,
            diagnosticSummary: "Residual chunk_03 detected",
          };
        }
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "rag_chunks: verified empty after compaction",
        };
      },
    };

    const integrations: DecryptedIntegration[] = [
      {
        id: "66666666-6666-6666-6666-666666666666",
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: "Upstash Vector",
        connectorType: "UPSTASH_VECTOR",
        endpoint: "https://vector.upstash.io",
        lookupKey: "subject_hash",
        defaultPolicy: "ERASE",
        credentialKeys: [],
        credentials: {},
        metadata: {},
        status: "CONNECTED",
        lastLatencyMs: 12,
        lastTestedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    const orchestrator = new ErasureOrchestrator({
      ledger,
      loadIntegrations: async () => integrations,
      getReadOnlyAdapter: () => asReadOnlyAdapter(vectorAdapter),
      getWriteAdapter: () => vectorAdapter,
      pollDelayMs: 1,
    });
    const app = createApp({ ledger, orchestrator });

    const created = await request(app)
      .post("/api/v1/erasure")
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
      .send({
        identifier_type: "EMAIL",
        identifier: "locked.receipt@example.test",
        origin: "MCP",
      });

    expect(created.status).toBe(202);
    expect(created.body.status).toBe("FAILED_CHECK");

    const lockedReceipt = await request(app)
      .get(`/api/v1/erasure/${created.body.job_id}/receipt`)
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);

    expect(lockedReceipt.status).toBe(409);
    expect(lockedReceipt.body.error).toBe("CERTIFICATE_LOCKED");
    expect(lockedReceipt.body.status).toBe("FAILED_CHECK");
    expect(lockedReceipt.body.quarantined_items).toHaveLength(1);
    const quarantinedNodeId = lockedReceipt.body.quarantined_items[0].node_id;

    // Human operator resolves quarantine via console route
    failVector = false;
    const retryRes = await request(app)
      .post(`/api/jobs/${created.body.job_id}/retry/${quarantinedNodeId}`)
      .send({ resolutionNote: "Force compacted in console", overrideChaos: true });
    expect(retryRes.status).toBe(200);
    expect(retryRes.body.job.state).toBe("CERTIFIED");

    // Receipt now unlocks with 200 OK + valid Ed25519 signature + valid chain
    const unlocked = await request(app)
      .get(`/api/v1/erasure/${created.body.job_id}/receipt`)
      .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);

    expect(unlocked.status).toBe(200);
    expect(unlocked.body.origin).toBe("MCP");
    expect(unlocked.body.chain_valid).toBe(true);
    expect(unlocked.body.signature_valid).toBe(true);
    expect(unlocked.body.receipt.zeroPiiVerified).toBe(true);
    expect(unlocked.body.traces.length).toBeGreaterThan(0);
    expect(JSON.stringify(unlocked.body)).not.toContain("locked.receipt@example.test");
  });

  it("delivers HMAC-SHA256 signed webhook callbacks without failing erasure when webhook fails", async () => {
    const { app } = buildTestHarness();
    const webhookCalls: Array<{ url: string; sig: string | null; body: string }> = [];

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (input, init) => {
        const headers = new Headers(init?.headers);
        webhookCalls.push({
          url: String(input),
          sig: headers.get("x-unvector-signature"),
          body: String(init?.body ?? ""),
        });
        return new Response("ok", { status: 200 });
      });

    try {
      const res = await request(app)
        .post("/api/v1/erasure")
        .set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`)
        .send({
          identifier_type: "EMAIL",
          identifier: "webhook.user@example.test",
          webhook_url: "https://hooks.example.test/unvector",
        });

      expect(res.status).toBe(200);
      expect(webhookCalls).toHaveLength(1);
      expect(webhookCalls[0].url).toBe("https://hooks.example.test/unvector");
      expect(webhookCalls[0].sig).toBe(signWebhookPayload(webhookCalls[0].body));
      const parsed = JSON.parse(webhookCalls[0].body);
      expect(parsed).toMatchObject({
        event: "erasure.completed",
        job_id: res.body.job_id,
        origin: "API",
        status: "COMPLETED",
        certificate_unlocked: true,
      });
      expect(webhookCalls[0].body).not.toContain("webhook.user@example.test");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
