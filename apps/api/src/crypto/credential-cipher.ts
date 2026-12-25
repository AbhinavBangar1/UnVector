import crypto from "node:crypto";
import { env } from "../config/env.js";

const CIPHER_VERSION = "v1";

function deriveAes256Key(masterSecret: string): Buffer {
  return crypto.createHash("sha256").update(masterSecret, "utf8").digest();
}

/**
 * Encrypts user-supplied integration credentials using AES-256-GCM.
 * Format: `v1:<iv_b64url>:<authTag_b64url>:<ciphertext_b64url>`
 */
export function encryptCredentials(
  credentials: Record<string, string>,
  masterSecret: string = env.UNVECTOR_CREDENTIAL_KEY
): string {
  const key = deriveAes256Key(masterSecret);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const plaintext = JSON.stringify(credentials);
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    CIPHER_VERSION,
    iv.toString("base64url"),
    authTag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

export function decryptCredentials(
  encodedPayload: string,
  masterSecret: string = env.UNVECTOR_CREDENTIAL_KEY
): Record<string, string> {
  const parts = encodedPayload.split(":");
  if (parts.length !== 4 || parts[0] !== CIPHER_VERSION) {
    throw new Error("Invalid encrypted credential payload format");
  }

  const [, ivB64, tagB64, dataB64] = parts;
  const iv = Buffer.from(ivB64, "base64url");
  const authTag = Buffer.from(tagB64, "base64url");
  const ciphertext = Buffer.from(dataB64, "base64url");

  const key = deriveAes256Key(masterSecret);
  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]).toString("utf8");

  return JSON.parse(decrypted) as Record<string, string>;
}
