import crypto from "node:crypto";
import type { IdentifierType } from "@unvector/shared";
import { env } from "../config/env.js";

export function normalizeIdentifier(
  rawInput: string,
  identifierType: IdentifierType
): string {
  const trimmed = rawInput.trim();

  switch (identifierType) {
    case "EMAIL":
      return trimmed.toLowerCase();
    case "PHONE": {
      const hasPlus = trimmed.startsWith("+");
      const digits = trimmed.replace(/\D/g, "");
      return `${hasPlus ? "+" : ""}${digits}`;
    }
    case "USER_ID":
    case "EXTERNAL_ID":
      return trimmed;
  }
}

/**
 * Derives a versioned HMAC-SHA256 correlation key (`v1:<hex>`).
 * Requires an explicit `identifierType` chosen by the caller (no heuristic guessing).
 */
export function deriveSubjectHash(
  rawInput: string,
  identifierType: IdentifierType,
  options?: {
    pepper?: string;
    pepperVersion?: string;
  }
): {
  subjectHash: string;
  identifierType: IdentifierType;
  pepperVersion: string;
} {
  const pepper = options?.pepper ?? env.UNVECTOR_SUBJECT_PEPPER;
  const pepperVersion = options?.pepperVersion ?? env.UNVECTOR_PEPPER_VERSION;
  const normalized = normalizeIdentifier(rawInput, identifierType);

  const digest = crypto
    .createHmac("sha256", pepper)
    .update(`${identifierType}:${normalized}`, "utf8")
    .digest("hex");

  return {
    subjectHash: `${pepperVersion}:${digest}`,
    identifierType,
    pepperVersion,
  };
}

/**
 * Constant-time re-verification allowing auditors to check a presented identifier
 * against a historical certificate without storing raw PII.
 */
export function verifySubjectHash(
  rawInput: string,
  identifierType: IdentifierType,
  expectedSubjectHash: string,
  options?: {
    pepper?: string;
    pepperVersion?: string;
  }
): boolean {
  const { subjectHash } = deriveSubjectHash(rawInput, identifierType, options);
  const actualBuf = Buffer.from(subjectHash, "utf8");
  const expectedBuf = Buffer.from(expectedSubjectHash, "utf8");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeysDeep);
  if (value && typeof value === "object") {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value).sort()) {
      sorted[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

export function sha256Hex(payload: unknown): string {
  const serialized =
    typeof payload === "string"
      ? payload
      : JSON.stringify(sortKeysDeep(payload));
  const digest = crypto
    .createHash("sha256")
    .update(serialized, "utf8")
    .digest("hex");
  return `sha256:${digest}`;
}
