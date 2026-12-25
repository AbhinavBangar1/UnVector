import { describe, expect, it } from "vitest";
import {
  decryptCredentials,
  encryptCredentials,
} from "../crypto/credential-cipher.js";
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
