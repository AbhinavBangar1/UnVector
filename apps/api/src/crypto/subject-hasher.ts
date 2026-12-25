import crypto from "node:crypto";
import type { IdentifierType } from "@unvector/shared";
import { env } from "../config/env.js";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?[0-9\s().-]{7,20}$/;
const USER_ID_REGEX = /^(usr_|user_|u_)?[a-zA-Z0-9_-]{3,64}$/;

export function detectIdentifierType(rawInput: string): IdentifierType {
  const trimmed = rawInput.trim();
  if (EMAIL_REGEX.test(trimmed)) return "EMAIL";
  if (PHONE_REGEX.test(trimmed) && trimmed.replace(/\D/g, "").length >= 7) {
    return "PHONE";
  }
  if (USER_ID_REGEX.test(trimmed)) return "USER_ID";
  return "EXTERNAL_ID";
}

export function normalizeIdentifier(
  rawInput: string,
  explicitType?: IdentifierType
): { normalized: string; identifierType: IdentifierType } {
  const trimmed = rawInput.trim();
  const identifierType = explicitType ?? detectIdentifierType(trimmed);

  switch (identifierType) {
    case "EMAIL":
      return { normalized: trimmed.toLowerCase(), identifierType };
    case "PHONE": {
      const hasPlus = trimmed.startsWith("+");
      const digits = trimmed.replace(/\D/g, "");
      return {
        normalized: `${hasPlus ? "+" : ""}${digits}`,
        identifierType,
      };
    }
    case "USER_ID":
    case "EXTERNAL_ID":
      return { normalized: trimmed, identifierType };
  }
}

/**
 * Derives a versioned HMAC-SHA256 correlation key (`v1:<hex>`).
 * Raw PII is normalized in memory and never returned or persisted.
 */
export function deriveSubjectHash(
  rawInput: string,
  options?: {
    identifierType?: IdentifierType;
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
  const { normalized, identifierType } = normalizeIdentifier(
    rawInput,
    options?.identifierType
  );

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
  expectedSubjectHash: string,
  options?: {
    identifierType?: IdentifierType;
    pepper?: string;
    pepperVersion?: string;
  }
): boolean {
  const { subjectHash } = deriveSubjectHash(rawInput, options);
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
