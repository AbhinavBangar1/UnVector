import crypto from "node:crypto";
import type { SignedReceipt } from "@unvector/shared";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

interface KeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
  keyId: string;
}

let cachedKeyPair: KeyPair | null = null;

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, "\n").trim();
}

export function getSigningKeyPair(): KeyPair {
  if (cachedKeyPair) return cachedKeyPair;

  if (env.UNVECTOR_ED25519_PRIVATE_KEY_PEM && env.UNVECTOR_ED25519_PUBLIC_KEY_PEM) {
    cachedKeyPair = {
      privateKeyPem: normalizePem(env.UNVECTOR_ED25519_PRIVATE_KEY_PEM),
      publicKeyPem: normalizePem(env.UNVECTOR_ED25519_PUBLIC_KEY_PEM),
      keyId: env.UNVECTOR_SIGNING_KEY_ID,
    };
    return cachedKeyPair;
  }

  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  logger.warn(
    { keyId: env.UNVECTOR_SIGNING_KEY_ID },
    "Using ephemeral Ed25519 keypair (configure UNVECTOR_ED25519_*_PEM for persistent signing)"
  );

  cachedKeyPair = {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    keyId: env.UNVECTOR_SIGNING_KEY_ID,
  };
  return cachedKeyPair;
}

export function canonicalReceiptMessage(params: {
  jobId: string;
  subjectHash: string;
  merkleRoot: string;
  nodeCount: number;
  traceCount: number;
  zeroPiiVerified: boolean;
  issuedAt: string;
}): string {
  return JSON.stringify({
    jobId: params.jobId,
    subjectHash: params.subjectHash,
    merkleRoot: params.merkleRoot,
    nodeCount: params.nodeCount,
    traceCount: params.traceCount,
    zeroPiiVerified: params.zeroPiiVerified,
    issuedAt: params.issuedAt,
  });
}

export function signReceiptPayload(params: {
  id?: string;
  jobId: string;
  subjectHash: string;
  merkleRoot: string;
  nodeCount: number;
  traceCount: number;
  zeroPiiVerified: boolean;
  issuedAt?: string;
}): SignedReceipt {
  const issuedAt = params.issuedAt ?? new Date().toISOString();
  const keyPair = getSigningKeyPair();
  const message = canonicalReceiptMessage({ ...params, issuedAt });

  const signature = crypto
    .sign(null, Buffer.from(message, "utf8"), keyPair.privateKeyPem)
    .toString("base64url");

  return {
    id: params.id ?? crypto.randomUUID(),
    jobId: params.jobId,
    subjectHash: params.subjectHash,
    merkleRoot: params.merkleRoot,
    signatureEd25519: signature,
    publicKeyId: keyPair.keyId,
    publicKeyPem: keyPair.publicKeyPem,
    nodeCount: params.nodeCount,
    traceCount: params.traceCount,
    zeroPiiVerified: params.zeroPiiVerified,
    issuedAt,
  };
}

export function verifySignedReceipt(receipt: SignedReceipt): boolean {
  try {
    const message = canonicalReceiptMessage({
      jobId: receipt.jobId,
      subjectHash: receipt.subjectHash,
      merkleRoot: receipt.merkleRoot,
      nodeCount: receipt.nodeCount,
      traceCount: receipt.traceCount,
      zeroPiiVerified: receipt.zeroPiiVerified,
      issuedAt: receipt.issuedAt,
    });

    return crypto.verify(
      null,
      Buffer.from(message, "utf8"),
      receipt.publicKeyPem,
      Buffer.from(receipt.signatureEd25519, "base64url")
    );
  } catch {
    return false;
  }
}
