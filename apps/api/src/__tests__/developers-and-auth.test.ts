import crypto from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { verifySupabaseJwt } from "../lib/console-auth.js";

describe("Developer Console API & JWT Verification", () => {
  it("lists developer overview, creates/revokes API keys, manages webhooks, and enforces human-only MCP lock", async () => {
    const ledger = new InMemoryLedgerStore();
    const app = createApp({ ledger });

    const overviewRes = await request(app).get("/api/developers/overview");
    expect(overviewRes.status).toBe(200);
    expect(Array.isArray(overviewRes.body.apiKeys)).toBe(true);
    expect(Array.isArray(overviewRes.body.webhooks)).toBe(true);
    expect(overviewRes.body.mcpTools.length).toBeGreaterThanOrEqual(4);

    // Create + verify real Bearer API key works on /api/v1/erasure/preview + revoke
    const createKeyRes = await request(app)
      .post("/api/developers/api-keys")
      .send({ name: "CI Runner" });
    expect(createKeyRes.status).toBe(201);
    const rawKey = createKeyRes.body.rawKey as string;
    expect(rawKey).toMatch(/^uv_live_/);
    const keyId = createKeyRes.body.apiKey.id as string;

    const revealRes = await request(app).get(`/api/developers/api-keys/${keyId}/reveal`);
    expect(revealRes.status).toBe(200);
    expect(revealRes.body.rawKey).toBe(rawKey);

    const previewRes = await request(app)
      .post("/api/v1/erasure/preview")
      .set("Authorization", `Bearer ${rawKey}`)
      .send({
        identifier_type: "EMAIL",
        identifier: "person@example.com",
        jurisdiction: "GDPR_ART_17",
      });
    expect(previewRes.status).toBe(200);

    const afterCallOverview = await request(app).get("/api/developers/overview");
    const createdEntry = (afterCallOverview.body.apiKeys as Array<{ id: string; requests30d: string }>).find(
      (k) => k.id === keyId
    );
    expect(createdEntry?.requests30d).toBe("1");

    const delKeyRes = await request(app).delete(`/api/developers/api-keys/${keyId}`);
    expect(delKeyRes.status).toBe(204);

    const revokedRes = await request(app)
      .post("/api/v1/erasure/preview")
      .set("Authorization", `Bearer ${rawKey}`)
      .send({
        identifier_type: "EMAIL",
        identifier: "person@example.com",
        jurisdiction: "GDPR_ART_17",
      });
    expect(revokedRes.status).toBe(401);

    // Create + delete webhook
    const createWhRes = await request(app)
      .post("/api/developers/webhooks")
      .send({
        endpoint: "https://example.com/webhooks/unvector",
        events: "job.certified",
      });
    expect(createWhRes.status).toBe(201);
    const whId = createWhRes.body.webhook.id as string;

    const delWhRes = await request(app).delete(`/api/developers/webhooks/${whId}`);
    expect(delWhRes.status).toBe(204);

    // Toggle normal tool succeeds, human-only tool returns 403
    const toggleOk = await request(app)
      .patch("/api/developers/mcp-tools/tool-scan")
      .send({ enabled: false });
    expect(toggleOk.status).toBe(200);
    expect(toggleOk.body.tool.enabled).toBe(false);

    const toggleLocked = await request(app)
      .patch("/api/developers/mcp-tools/tool-human")
      .send({ enabled: true });
    expect(toggleLocked.status).toBe(403);
    expect(toggleLocked.body.error).toBe("HUMAN_ONLY_LOCKED");
  });

  it("verifies HS256 Supabase JWTs and rejects tampered or expired tokens", async () => {
    const prevSecret = env.SUPABASE_JWT_SECRET;
    env.SUPABASE_JWT_SECRET = "test-super-secret-jwt-key-32-chars!!";

    try {
      const signJwt = (payload: Record<string, unknown>, secret: string) => {
        const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
        const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
        const sig = crypto
          .createHmac("sha256", secret)
          .update(`${header}.${body}`)
          .digest("base64url");
        return `${header}.${body}.${sig}`;
      };

      const validToken = signJwt(
        { sub: "usr_123", email: "dpo@acmecorp.com", exp: Math.floor(Date.now() / 1000) + 300 },
        env.SUPABASE_JWT_SECRET
      );
      const decoded = await verifySupabaseJwt(validToken);
      expect(decoded?.sub).toBe("usr_123");

      const wrongSecretToken = signJwt(
        { sub: "usr_123", exp: Math.floor(Date.now() / 1000) + 300 },
        "wrong-secret"
      );
      expect(await verifySupabaseJwt(wrongSecretToken)).toBeNull();

      const expiredToken = signJwt(
        { sub: "usr_123", exp: Math.floor(Date.now() / 1000) - 60 },
        env.SUPABASE_JWT_SECRET
      );
      expect(await verifySupabaseJwt(expiredToken)).toBeNull();
    } finally {
      env.SUPABASE_JWT_SECRET = prevSecret;
    }
  });
});
