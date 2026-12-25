import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";

describe("Self-test benchmark suite", () => {
  it("runs all 5 end-to-end fault scenarios with 100% passing assertions", async () => {
    const app = createApp();
    const res = await request(app).post("/api/benchmarks/run").send();

    expect(res.status).toBe(200);
    expect(res.body.allPassed).toBe(true);
    expect(res.body.results).toHaveLength(5);

    for (const r of res.body.results) {
      expect(r.passed).toBe(true);
      expect(r.assertions.zeroPiiInLogs).toBe(true);
      expect(r.assertions.idempotencyMaintained).toBe(true);
      expect(r.assertions.hashChainValid).toBe(true);
      expect(r.assertions.expectedOutcomeMatched).toBe(true);
    }
  });
});
