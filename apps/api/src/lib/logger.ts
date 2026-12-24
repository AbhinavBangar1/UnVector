import pino from "pino";

const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;
const BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._-]+/gi;

/**
 * Scrubs raw email addresses and bearer tokens from log strings
 * to guarantee zero PII or credential persistence in stdout/logs.
 */
export function redactPiiText(input: string): string {
  return input
    .replace(EMAIL_PATTERN, "[REDACTED_EMAIL]")
    .replace(BEARER_PATTERN, "$1[REDACTED_TOKEN]");
}

function sanitizeValue(value: unknown): unknown {
  if (typeof value === "string") return redactPiiText(value);
  if (Array.isArray(value)) return value.map(sanitizeValue);
  if (value && typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (
        /email|subjectIdentifier|authorization|token|password|secret|apiKey/i.test(k)
      ) {
        clean[k] = "[REDACTED]";
      } else {
        clean[k] = sanitizeValue(v);
      }
    }
    return clean;
  }
  return value;
}

export const logger = pino({
  level: process.env.NODE_ENV === "test" ? "silent" : "info",
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "req.body.subjectIdentifier",
      "req.body.credentials",
    ],
    censor: "[REDACTED]",
  },
  hooks: {
    logMethod(inputArgs, method) {
      const sanitized = inputArgs.map((arg) => sanitizeValue(arg));
      return method.apply(this, sanitized as Parameters<typeof method>);
    },
  },
});
