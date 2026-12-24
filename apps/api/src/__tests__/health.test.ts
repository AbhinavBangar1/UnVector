import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { redactPiiText } from "../lib/logger.js";

describe("UnVector API core", () => {
  it("responds with service health metadata", async () => {
    const app = createApp();
    const res = await request(app).get("/health");
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("ok");
    expect(res.body.service).toBe("unvector-api");
    expect(res.body.pepperVersion).toBe("v1");
  });

  it("scrubs raw emails and bearer tokens from log strings", () => {
    const raw =
      "Failed for aria.vance@acme.io with Authorization Bearer secret_tok_123";
    const scrubbed = redactPiiText(raw);
    expect(scrubbed).not.toContain("aria.vance@acme.io");
    expect(scrubbed).not.toContain("secret_tok_123");
    expect(scrubbed).toContain("[REDACTED_EMAIL]");
    expect(scrubbed).toContain("[REDACTED_TOKEN]");
  });
});
