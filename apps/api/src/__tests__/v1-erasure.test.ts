import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import type { ConnectorAdapter } from "../connectors/types.js";
import { asReadOnlyAdapter } from "../connectors/types.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

function buildTestHarness(options?: { withLegalHold?: boolean }) {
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

  const orchestrator = new ErasureOrchestrator({
    ledger,
    loadIntegrations: async () => integrations,
    getReadOnlyAdapter: () => asReadOnlyAdapter(stripeAdapter),
    getWriteAdapter: () => stripeAdapter,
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
});
