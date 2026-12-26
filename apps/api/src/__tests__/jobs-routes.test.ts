import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { asReadOnlyAdapter, type ConnectorAdapter } from "../connectors/types.js";
import { sha256Hex } from "../crypto/subject-hasher.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

describe("Jobs & Webhook Guard HTTP routes", () => {
  it("supports discovery preview, approval, certification, chain verification, and webhook guard", async () => {
    const ledger = new InMemoryLedgerStore();
    const stripeAdapter: ConnectorAdapter = {
      connectorType: "STRIPE",
      async discover() {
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
          summary: "Deleted Stripe customer cus_001",
          externalIdHash: sha256Hex("cus_001"),
        };
      },
      async verifyAbsent() {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "stripe_customers: clean",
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
        credentialKeys: ["secretKey"],
        credentials: { secretKey: "sk_test" },
        metadata: {},
        status: "CONNECTED",
        lastLatencyMs: 20,
        lastTestedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    const orchestrator = new ErasureOrchestrator({
      ledger,
      loadIntegrations: async () => integrations,
      loadRules: async () => [],
      aliasLookup: async () => ({ aliases: [] }),
      getReadOnlyAdapter: () => asReadOnlyAdapter(stripeAdapter),
      getWriteAdapter: () => stripeAdapter,
    });

    const app = createApp({ ledger, orchestrator });

    // 1. Search & Preview (autoExecute: false)
    const preview = await request(app).post("/api/jobs").send({
      subjectIdentifier: "arthur.chevalier.1@acme-corp.test",
      identifierType: "EMAIL",
      autoExecute: false,
    });
    expect(preview.status).toBe(201);
    expect(preview.body.job.state).toBe("POLICY_GATED");
    const jobId = preview.body.job.id;

    // 2. Confirm / Approve & Execute -> CERTIFIED
    const approved = await request(app)
      .post(`/api/jobs/${jobId}/approve`)
      .send({ approverIdentifier: "dpo@acme.io" });
    expect(approved.status).toBe(200);
    expect(approved.body.job.state).toBe("CERTIFIED");
    expect(approved.body.receipt).not.toBeNull();

    // 3. Verify Hash Chain & Signature
    const verifyRes = await request(app)
      .post(`/api/jobs/${jobId}/verify-chain`)
      .send();
    expect(verifyRes.status).toBe(200);
    expect(verifyRes.body.chainValid).toBe(true);
    expect(verifyRes.body.signatureValid).toBe(true);

    // 4. List History
    const hist = await request(app).get("/api/jobs");
    expect(hist.status).toBe(200);
    expect(hist.body.summary.total).toBe(1);
    expect(hist.body.summary.certified).toBe(1);

    // 5. Delayed Stripe Webhook Guard Check
    const guard = await request(app).post("/api/webhooks/guard-check").send({
      storeType: "STRIPE",
      externalId: "cus_001",
    });
    expect(guard.status).toBe(200);
    expect(guard.body.allowed).toBe(false);
    expect(guard.body.blockedByTombstone).toBe(true);

    // 6. Read-only Scan Preview (does not create a job in ledger)
    const dryRun = await request(app).post("/api/jobs/preview").send({
      subjectIdentifier: "arthur.chevalier.1@acme-corp.test",
      identifierType: "EMAIL",
    });
    expect(dryRun.status).toBe(200);
    expect(dryRun.body.preview).toBe(true);
    expect(dryRun.body.discoveredCount).toBe(1);
    expect(dryRun.body.nodes).toHaveLength(1);
    const histAfterPreview = await request(app).get("/api/jobs");
    expect(histAfterPreview.body.summary.total).toBe(1);

    // 7. Reset Demo Workspace
    const resetRes = await request(app).post("/api/jobs/reset-demo").send();
    expect(resetRes.status).toBe(200);
    expect(resetRes.body.ok).toBe(true);
    expect(resetRes.body.deletedJobs).toBe(1);
    const histAfterReset = await request(app).get("/api/jobs");
    expect(histAfterReset.body.summary.total).toBe(0);
  });
});
