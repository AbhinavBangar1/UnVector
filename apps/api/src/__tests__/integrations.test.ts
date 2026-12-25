import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { encryptCredentials } from "../crypto/credential-cipher.js";
import { probeConnector } from "../integrations/probe.js";
import {
  sanitizeIntegrationRow,
  type IntegrationRow,
} from "../integrations/registry.js";

describe("Dynamic integrations registry & probes", () => {
  it("never exposes encrypted or raw credentials in sanitized integration DTOs", () => {
    const encrypted = encryptCredentials({
      secretKey: "sk_test_super_secret_123",
      webhookSecret: "whsec_456",
    });

    const row: IntegrationRow = {
      id: "11111111-1111-1111-1111-111111111111",
      workspace_id: "00000000-0000-0000-0000-000000000001",
      name: "Stripe Production",
      connector_type: "STRIPE",
      endpoint: "https://api.stripe.com",
      lookup_key: "email",
      default_policy: "ANONYMIZE_RETAIN",
      encrypted_credentials: encrypted,
      metadata_json: { statutoryYears: 7 },
      status: "CONNECTED",
      last_latency_ms: 42,
      last_tested_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    };

    const sanitized = sanitizeIntegrationRow(row);
    const serialized = JSON.stringify(sanitized);

    expect(sanitized.credentialKeys).toEqual(["secretKey", "webhookSecret"]);
    expect(serialized).not.toContain("sk_test_super_secret_123");
    expect(serialized).not.toContain("whsec_456");
    expect(serialized).not.toContain(encrypted);
  });

  it("validates POST /api/integrations payloads via Zod", async () => {
    const app = createApp();
    const res = await request(app).post("/api/integrations").send({
      name: "X", // too short
      connectorType: "UNKNOWN_STORE",
    });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("VALIDATION_ERROR");
  });

  it("reports clear non-crashing probe failure when credentials are missing", async () => {
    const result = await probeConnector({
      connectorType: "STRIPE",
      credentials: {},
    });
    expect(result.ok).toBe(false);
    expect(result.detail).toContain("Missing Stripe secretKey");
  });
});
