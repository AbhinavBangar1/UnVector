import { describe, expect, it } from "vitest";
import { ConnectorHttpError } from "../connectors/hubspot.adapter.js";
import {
  CircuitBreaker,
  CircuitOpenError,
} from "../resilience/circuit-breaker.js";
import {
  InMemoryIdempotencyStore,
  makeAttemptId,
  makeIdempotencyKey,
  runIdempotent,
} from "../resilience/idempotency-store.js";
import { withExponentialBackoff } from "../resilience/retry.js";

describe("Resilience middleware (idempotency, backoff, circuit breaker)", () => {
  it("keeps idempotency key constant across retries and prevents duplicate execution", async () => {
    const k1 = makeIdempotencyKey("job_1", "node_hs");
    const k2 = makeIdempotencyKey("job_1", "node_hs");
    expect(k1).toBe("job_1:node_hs");
    expect(k1).toBe(k2);
    expect(makeAttemptId("job_1", "node_hs", 1)).toBe("job_1:node_hs:attempt_1");
    expect(makeAttemptId("job_1", "node_hs", 2)).toBe("job_1:node_hs:attempt_2");

    const store = new InMemoryIdempotencyStore();
    let executions = 0;

    const first = await runIdempotent(
      store,
      { jobId: "job_1", nodeId: "node_hs", idempotencyKey: k1 },
      async () => {
        executions++;
        return { deleted: 1 };
      }
    );
    expect(first.deduplicated).toBe(false);
    expect(executions).toBe(1);

    const second = await runIdempotent(
      store,
      { jobId: "job_1", nodeId: "node_hs", idempotencyKey: k1 },
      async () => {
        executions++;
        return { deleted: 1 };
      }
    );
    expect(second.deduplicated).toBe(true);
    expect(second.responseHash).toBe(first.responseHash);
    expect(executions).toBe(1);
  });

  it("retries 429 and 503 with exponential backoff and stops on non-retryable 401", async () => {
    const delays: number[] = [];
    let callCount = 0;

    const ok = await withExponentialBackoff(
      async () => {
        callCount++;
        if (callCount === 1) throw new ConnectorHttpError(429, "Rate limit", 25);
        if (callCount === 2) throw new ConnectorHttpError(503, "Unavailable");
        return "recovered";
      },
      {
        maxAttempts: 4,
        baseDelayMs: 10,
        jitterMs: 5,
        sleepFn: async (ms) => {
          delays.push(ms);
        },
      }
    );

    expect(ok.result).toBe("recovered");
    expect(ok.retryCount).toBe(2);
    expect(delays[0]).toBe(25);
    expect(delays.length).toBe(2);

    await expect(
      withExponentialBackoff(
        async () => {
          throw new ConnectorHttpError(401, "Unauthorized");
        },
        { sleepFn: async () => {} }
      )
    ).rejects.toThrow("Unauthorized");
  });

  it("trips circuit breaker OPEN after threshold and resets via HALF_OPEN", async () => {
    let clock = 1000;
    const breaker = new CircuitBreaker(2, 5000, () => clock);

    await expect(
      breaker.execute("hubspot", async () => {
        throw new Error("503");
      })
    ).rejects.toThrow();
    expect(breaker.getState("hubspot")).toBe("CLOSED");

    await expect(
      breaker.execute("hubspot", async () => {
        throw new Error("503");
      })
    ).rejects.toThrow();
    expect(breaker.getState("hubspot")).toBe("OPEN");

    await expect(
      breaker.execute("hubspot", async () => "ok")
    ).rejects.toBeInstanceOf(CircuitOpenError);

    // Advance past cooldown -> HALF_OPEN -> CLOSED on success
    clock += 6000;
    expect(breaker.getState("hubspot")).toBe("HALF_OPEN");
    const recovered = await breaker.execute("hubspot", async () => "healthy");
    expect(recovered).toBe("healthy");
    expect(breaker.getState("hubspot")).toBe("CLOSED");
  });
});
