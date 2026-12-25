import { describe, expect, it } from "vitest";
import {
  buildTraceEntry,
  GENESIS_HASH,
  verifyTraceChain,
} from "../crypto/hash-chain.js";
import {
  signReceiptPayload,
  verifySignedReceipt,
} from "../crypto/receipt-signer.js";
import { sha256Hex } from "../crypto/subject-hasher.js";

describe("SHA-256 trace hash chain & Ed25519 signer", () => {
  it("builds a verifiable trace chain and detects tampering", () => {
    const t1 = buildTraceEntry({
      prevTraceHash: GENESIS_HASH,
      jobId: "job_001",
      nodeId: null,
      agentRole: "INGESTION_RESOLVER",
      toolScope: "INGEST",
      attemptId: "job_001:ingest:1",
      summary: "Derived subject_hash in memory",
      inputHash: sha256Hex({ type: "EMAIL" }),
      outputHash: sha256Hex({ subjectHash: "v1:abc" }),
      latencyMs: 12,
    });

    const t2 = buildTraceEntry({
      prevTraceHash: t1.traceHash,
      jobId: "job_001",
      nodeId: "node_pg",
      agentRole: "CONNECTOR_EXECUTOR",
      toolScope: "WRITE_SCOPED",
      attemptId: "job_001:node_pg:1",
      summary: "Deleted relational profile",
      inputHash: sha256Hex({ idempotencyKey: "job_001:node_pg" }),
      outputHash: sha256Hex({ deleted: 1 }),
      latencyMs: 38,
    });

    const validResult = verifyTraceChain([t1, t2]);
    expect(validResult.valid).toBe(true);
    expect(validResult.totalLinks).toBe(2);
    expect(validResult.brokenAtIndex).toBeNull();
    expect(validResult.merkleRoot.startsWith("sha256:")).toBe(true);

    // Tamper with trace 1 summary
    const tampered = [{ ...t1, summary: "Tampered summary" }, t2];
    const invalidResult = verifyTraceChain(tampered);
    expect(invalidResult.valid).toBe(false);
    expect(invalidResult.brokenAtIndex).toBe(0);
  });

  it("signs and verifies Ed25519 compliance receipts", () => {
    const receipt = signReceiptPayload({
      jobId: "job_001",
      subjectHash: "v1:9f8a4c71",
      merkleRoot: "sha256:abcd1234",
      nodeCount: 4,
      traceCount: 6,
      zeroPiiVerified: true,
    });

    expect(verifySignedReceipt(receipt)).toBe(true);

    // Tamper with merkleRoot
    expect(
      verifySignedReceipt({ ...receipt, merkleRoot: "sha256:tampered" })
    ).toBe(false);

    // Tamper with signature
    expect(
      verifySignedReceipt({
        ...receipt,
        signatureEd25519: receipt.signatureEd25519.slice(0, -3) + "AAA",
      })
    ).toBe(false);
  });
});
