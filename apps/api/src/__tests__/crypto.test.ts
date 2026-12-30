import { describe, expect, it } from "vitest";
import {
  decryptCredentials,
  encryptCredentials,
} from "../crypto/credential-cipher.js";
import {
  GENESIS_HASH,
  buildTraceEntry,
  nextMonotonicIso,
  orderTracesByChain,
  verifyTraceChain,
} from "../crypto/hash-chain.js";
import {
  deriveSubjectHash,
  sha256Hex,
  verifySubjectHash,
} from "../crypto/subject-hasher.js";

describe("Subject HMAC hasher", () => {
  it("normalizes explicit identifier types into versioned HMAC hashes", () => {
    const emailA = deriveSubjectHash("  Aria.Vance@Acme.io ", "EMAIL");
    const emailB = deriveSubjectHash("aria.vance@acme.io", "EMAIL");
    expect(emailA.identifierType).toBe("EMAIL");
    expect(emailA.subjectHash).toBe(emailB.subjectHash);
    expect(emailA.subjectHash.startsWith("v1:")).toBe(true);
    expect(emailA.subjectHash).not.toContain("aria.vance");

    const phoneA = deriveSubjectHash("+91 98765-73142", "PHONE");
    const phoneB = deriveSubjectHash("+919876573142", "PHONE");
    expect(phoneA.subjectHash).toBe(phoneB.subjectHash);

    // Same numeric string under different explicit types must produce distinct hashes
    const numericExt = deriveSubjectHash("90418277", "EXTERNAL_ID");
    const numericPhone = deriveSubjectHash("90418277", "PHONE");
    expect(numericExt.subjectHash).not.toBe(numericPhone.subjectHash);

    expect(
      verifySubjectHash("ARIA.VANCE@ACME.IO", "EMAIL", emailA.subjectHash)
    ).toBe(true);
    expect(
      verifySubjectHash("other@acme.io", "EMAIL", emailA.subjectHash)
    ).toBe(false);
  });

  it("produces canonical order-independent SHA-256 hashes for trace payloads", () => {
    const h1 = sha256Hex({ b: 2, a: 1 });
    const h2 = sha256Hex({ a: 1, b: 2 });
    expect(h1).toBe(h2);
    expect(h1.startsWith("sha256:")).toBe(true);
  });
});

describe("AES-256-GCM credential cipher", () => {
  it("encrypts and decrypts credentials with unique IVs and tamper detection", () => {
    const creds = {
      token: "pat-na1-secret-123",
      connectionUrl: "https://us1.upstash.io",
    };

    const enc1 = encryptCredentials(creds);
    const enc2 = encryptCredentials(creds);
    expect(enc1).not.toBe(enc2);
    expect(enc1).not.toContain("pat-na1-secret-123");

    expect(decryptCredentials(enc1)).toEqual(creds);
    expect(decryptCredentials(enc2)).toEqual(creds);

    const parts = enc1.split(":");
    parts[3] = parts[3].slice(0, -2) + "AA";
    expect(() => decryptCredentials(parts.join(":"))).toThrow();

    expect(() =>
      decryptCredentials(enc1, "different-secret-key-0000000000")
    ).toThrow();
  });
});

describe("SHA-256 trace chain ordering", () => {
  it("reconstructs valid linked order when SQL rows share identical timestamps", () => {
    const jobId = "00000000-0000-4000-8000-000000000001";
    const sharedTs = "2026-12-30T20:11:24.000Z";

    const t1 = buildTraceEntry({
      prevTraceHash: GENESIS_HASH,
      jobId,
      nodeId: null,
      agentRole: "INGESTION_RESOLVER",
      toolScope: "READ_ONLY",
      attemptId: "a1",
      summary: "step 1",
      inputHash: sha256Hex("in1"),
      outputHash: sha256Hex("out1"),
      latencyMs: 1,
      createdAt: "2026-12-30T20:11:20.000Z",
    });
    const t2 = buildTraceEntry({
      prevTraceHash: t1.traceHash,
      jobId,
      nodeId: "n1",
      agentRole: "CONNECTOR_EXECUTOR",
      toolScope: "WRITE_SCOPED",
      attemptId: "a2",
      summary: "step 2",
      inputHash: sha256Hex("in2"),
      outputHash: sha256Hex("out2"),
      latencyMs: 0,
      createdAt: sharedTs,
    });
    const t3 = buildTraceEntry({
      prevTraceHash: t2.traceHash,
      jobId,
      nodeId: "n2",
      agentRole: "CONNECTOR_EXECUTOR",
      toolScope: "WRITE_SCOPED",
      attemptId: "a3",
      summary: "step 3",
      inputHash: sha256Hex("in3"),
      outputHash: sha256Hex("out3"),
      latencyMs: 0,
      createdAt: sharedTs,
    });
    const t4 = buildTraceEntry({
      prevTraceHash: t3.traceHash,
      jobId,
      nodeId: "n3",
      agentRole: "CONNECTOR_EXECUTOR",
      toolScope: "WRITE_SCOPED",
      attemptId: "a4",
      summary: "step 4",
      inputHash: sha256Hex("in4"),
      outputHash: sha256Hex("out4"),
      latencyMs: 0,
      createdAt: sharedTs,
    });

    // Simulate tied ORDER BY created_at ASC returning [t1, t3, t2, t4]
    const outOfOrder = [t1, t3, t2, t4];
    expect(verifyTraceChain(outOfOrder).valid).toBe(false);

    const restored = orderTracesByChain(outOfOrder);
    expect(restored.map((t) => t.id)).toEqual([t1.id, t2.id, t3.id, t4.id]);
    expect(verifyTraceChain(restored).valid).toBe(true);
  });

  it("still detects tampered summary/hash breaks after ordering", () => {
    const jobId = "00000000-0000-4000-8000-000000000002";
    const t1 = buildTraceEntry({
      prevTraceHash: GENESIS_HASH,
      jobId,
      nodeId: null,
      agentRole: "INGESTION_RESOLVER",
      toolScope: "READ_ONLY",
      attemptId: "b1",
      summary: "original",
      inputHash: sha256Hex("in"),
      outputHash: sha256Hex("out"),
      latencyMs: 1,
    });
    const t2 = buildTraceEntry({
      prevTraceHash: t1.traceHash,
      jobId,
      nodeId: null,
      agentRole: "DISCOVERY_PLANNER",
      toolScope: "READ_ONLY",
      attemptId: "b2",
      summary: "next",
      inputHash: sha256Hex("in2"),
      outputHash: sha256Hex("out2"),
      latencyMs: 2,
    });

    const tampered = [{ ...t1, summary: "tampered" }, t2];
    const ordered = orderTracesByChain(tampered);
    const check = verifyTraceChain(ordered);
    expect(check.valid).toBe(false);
    expect(check.brokenAtIndex).toBe(0);
  });

  it("produces strictly increasing monotonic ISO timestamps", () => {
    const first = nextMonotonicIso();
    const second = nextMonotonicIso(first);
    const third = nextMonotonicIso(second);
    expect(Date.parse(second)).toBeGreaterThan(Date.parse(first));
    expect(Date.parse(third)).toBeGreaterThan(Date.parse(second));
  });
});
