import crypto from "node:crypto";
import type { SignedReceipt } from "@unvector/shared";
import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";

interface KeyPair {
  privateKeyPem: string;
  publicKeyPem: string;
  keyId: string;
  version: string;
  createdAt: string;
}

export interface PublicSigningKeyInfo {
  keyId: string;
  version: string;
  algorithm: "Ed25519";
  publicKeyPem: string;
  fingerprintSha256: string;
  certsSigned: number;
  status: "ACTIVE" | "RETIRED";
  createdAt: string;
}

let cachedKeyPair: KeyPair | null = null;
let keyVersionCounter = 1;
const retiredKeys: PublicSigningKeyInfo[] = [];
const signedCountByKeyId = new Map<string, number>();

function normalizePem(raw: string): string {
  return raw.replace(/\\n/g, "\n").trim();
}

export function getPublicKeyFingerprint(publicKeyPem: string): string {
  const digest = crypto
    .createHash("sha256")
    .update(normalizePem(publicKeyPem), "utf8")
    .digest("hex");
  return `sha256:${digest}`;
}

export function getSigningKeyPair(): KeyPair {
  if (cachedKeyPair) return cachedKeyPair;

  if (env.UNVECTOR_ED25519_PRIVATE_KEY_PEM && env.UNVECTOR_ED25519_PUBLIC_KEY_PEM) {
    cachedKeyPair = {
      privateKeyPem: normalizePem(env.UNVECTOR_ED25519_PRIVATE_KEY_PEM),
      publicKeyPem: normalizePem(env.UNVECTOR_ED25519_PUBLIC_KEY_PEM),
      keyId: env.UNVECTOR_SIGNING_KEY_ID,
      version: `v${keyVersionCounter}`,
      createdAt: new Date().toISOString(),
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
    version: `v${keyVersionCounter}`,
    createdAt: new Date().toISOString(),
  };
  return cachedKeyPair;
}

function toPublicKeyInfo(
  pair: KeyPair,
  status: "ACTIVE" | "RETIRED"
): PublicSigningKeyInfo {
  return {
    keyId: pair.keyId,
    version: pair.version,
    algorithm: "Ed25519",
    publicKeyPem: pair.publicKeyPem,
    fingerprintSha256: getPublicKeyFingerprint(pair.publicKeyPem),
    certsSigned: signedCountByKeyId.get(pair.keyId) ?? 0,
    status,
    createdAt: pair.createdAt,
  };
}

export function getSigningKeyStatus(): {
  active: PublicSigningKeyInfo;
  pepper: {
    algorithm: "HMAC-SHA256";
    version: string;
    mode: "server-side-enclave";
    status: "ACTIVE";
  };
  history: PublicSigningKeyInfo[];
} {
  const active = toPublicKeyInfo(getSigningKeyPair(), "ACTIVE");
  return {
    active,
    pepper: {
      algorithm: "HMAC-SHA256",
      version: env.UNVECTOR_PEPPER_VERSION,
      mode: "server-side-enclave",
      status: "ACTIVE",
    },
    history: [active, ...retiredKeys],
  };
}

export function rotateSigningKeyPair(): ReturnType<typeof getSigningKeyStatus> {
  const previous = getSigningKeyPair();
  retiredKeys.unshift(toPublicKeyInfo(previous, "RETIRED"));

  keyVersionCounter += 1;
  const nextVersion = `v${keyVersionCounter}`;
  const baseId = env.UNVECTOR_SIGNING_KEY_ID.replace(/-v\d+$/, "");
  const nextKeyId = `${baseId}-${nextVersion}`;

  const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519", {
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
    publicKeyEncoding: { type: "spki", format: "pem" },
  });

  cachedKeyPair = {
    privateKeyPem: privateKey,
    publicKeyPem: publicKey,
    keyId: nextKeyId,
    version: nextVersion,
    createdAt: new Date().toISOString(),
  };

  logger.info({ keyId: nextKeyId, version: nextVersion }, "Rotated active Ed25519 signing key");
  return getSigningKeyStatus();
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

  signedCountByKeyId.set(
    keyPair.keyId,
    (signedCountByKeyId.get(keyPair.keyId) ?? 0) + 1
  );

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
