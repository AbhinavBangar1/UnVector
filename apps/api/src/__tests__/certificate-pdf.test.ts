import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { asReadOnlyAdapter, type ConnectorAdapter } from "../connectors/types.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

describe("Signed PDF certificate & JSON receipt endpoints", () => {
  it("blocks PDF export before certification and serves a valid PDF + JSON receipt once certified", async () => {
    const ledger = new InMemoryLedgerStore();
    const pgAdapter: ConnectorAdapter = {
      connectorType: "POSTGRES",
      async discover() {
        return [
          {
            entityName: "app_users",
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
          summary: "Deleted user profile",
        };
      },
      async verifyAbsent() {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "app_users: clean",
        };
      },
    };

    const integrations: DecryptedIntegration[] = [
      {
        id: "66666666-6666-6666-6666-666666666666",
        workspaceId: "00000000-0000-0000-0000-000000000001",
        name: "Supabase PG",
        connectorType: "POSTGRES",
        endpoint: "primary",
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
      loadRules: async () => [],
      aliasLookup: async () => ({ aliases: [] }),
      getReadOnlyAdapter: () => asReadOnlyAdapter(pgAdapter),
      getWriteAdapter: () => pgAdapter,
    });

    const app = createApp({ ledger, orchestrator });

    // Preview only -> POLICY_GATED (PDF must be blocked with 409)
    const preview = await request(app).post("/api/jobs").send({
      subjectIdentifier: "arthur.chevalier.1@acme-corp.test",
      identifierType: "EMAIL",
      autoExecute: false,
    });
    const jobId = preview.body.job.id;

    const blockedPdf = await request(app).get(
      `/api/jobs/${jobId}/certificate.pdf`
    );
    expect(blockedPdf.status).toBe(409);
    expect(blockedPdf.body.error).toBe("RECEIPT_NOT_READY");

    // Approve -> CERTIFIED
    await request(app)
      .post(`/api/jobs/${jobId}/approve`)
      .send({ approverIdentifier: "dpo@acme.io" });

    // Fetch JSON receipt
    const jsonReceipt = await request(app).get(`/api/jobs/${jobId}/receipt`);
    expect(jsonReceipt.status).toBe(200);
    expect(jsonReceipt.body.chainValid).toBe(true);
    expect(jsonReceipt.body.signatureValid).toBe(true);

    // Download PDF certificate
    const pdfRes = await request(app)
      .get(`/api/jobs/${jobId}/certificate.pdf`)
      .buffer(true);
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers["content-type"]).toContain("application/pdf");
    expect(pdfRes.body.subarray(0, 5).toString("utf8")).toBe("%PDF-");
  });
});
