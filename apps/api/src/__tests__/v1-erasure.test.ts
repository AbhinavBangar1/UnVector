import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { asReadOnlyAdapter, type ConnectorAdapter } from "../connectors/types.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

function buildTestHarness() {
  const ledger = new InMemoryLedgerStore();
  let discoveryCount = 0;

  const stripeAdapter: ConnectorAdapter = {
    connectorType: "STRIPE",
    async discover() {
      discoveryCount += 1;
      return [
        {
          entityName: "stripe_customers",
          dataCategory: "USER_PROFILE",
          recordCount: 1,
          dependsOnEntities: [],
          legalHoldDetected: false,
          statutoryRetentionDetected: false,
        },
      ];
    },
    async executeMutation() {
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
      workspaceId: "00000000-0000-0000-0000-000000000001",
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
  return { app, getDiscoveryCount: () => discoveryCount };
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
});
