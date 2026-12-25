import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";

describe("Governance API (/api/policies & /api/keys)", () => {
  it("lists all 15 default policy rules, supports filtering, creating, and toggling", async () => {
    const app = createApp();

    const listRes = await request(app).get("/api/policies");
    expect(listRes.status).toBe(200);
    expect(listRes.body.rules).toHaveLength(15);
    expect(listRes.body.counts.total).toBe(15);

    const holdFilterRes = await request(app).get("/api/policies?action=HOLD_BLOCKED");
    expect(holdFilterRes.status).toBe(200);
    expect(holdFilterRes.body.rules.every((r: { requiredAction: string }) => r.requiredAction === "RETAIN")).toBe(true);

    const patchRes = await request(app)
      .patch("/api/policies/rule_04")
      .send({ isActive: false });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.rule.isActive).toBe(false);

    // Restore rule_04 so shared memory remains clean
    await request(app).patch("/api/policies/rule_04").send({ isActive: true });

    const createRes = await request(app)
      .post("/api/policies")
      .send({
        ruleId: "rule_99_custom",
        dataCategory: "CUSTOM_EXPORT_ARCHIVE",
        conditionText: "Delete custom export snapshots",
        requiredAction: "DELETE",
        requiresApproval: false,
        legalBasis: "GDPR Art. 17(1)",
      });
    expect(createRes.status).toBe(201);
    expect(createRes.body.rule.ruleId).toBe("rule_99_custom");
  });

  it("exposes Ed25519 public key metadata without secret material and supports key rotation", async () => {
    const app = createApp();

    const initialRes = await request(app).get("/api/keys");
    expect(initialRes.status).toBe(200);
    expect(initialRes.body.active.algorithm).toBe("Ed25519");
    expect(initialRes.body.active.publicKeyPem).toContain("BEGIN PUBLIC KEY");
    expect(initialRes.body.active.fingerprintSha256).toMatch(/^sha256:[a-f0-9]{64}$/);
    expect(initialRes.body.pepper.algorithm).toBe("HMAC-SHA256");
    expect(JSON.stringify(initialRes.body)).not.toContain("PRIVATE KEY");

    const prevKeyId = initialRes.body.active.keyId;
    const rotateRes = await request(app).post("/api/keys/rotate").send();
    expect(rotateRes.status).toBe(200);
    expect(rotateRes.body.active.keyId).not.toBe(prevKeyId);
    expect(rotateRes.body.history.length).toBeGreaterThanOrEqual(2);
    expect(rotateRes.body.history[1].status).toBe("RETIRED");
  });
});
