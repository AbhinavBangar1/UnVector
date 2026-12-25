import { ConnectorHttpError } from "../connectors/hubspot.adapter.js";
import { CircuitOpenError } from "./circuit-breaker.js";

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  jitterMs?: number;
  sleepFn?: (ms: number) => Promise<void>;
  onRetry?: (attempt: number, delayMs: number, err: unknown) => void;
}

export function isRetryableError(err: unknown): boolean {
  if (err instanceof CircuitOpenError) return false;
  if (err instanceof ConnectorHttpError) {
    return err.statusCode === 429 || err.statusCode >= 500;
  }
  if (err instanceof Error) {
    return /ECONNRESET|ETIMEDOUT|EAI_AGAIN|AbortError|fetch failed/i.test(
      err.message
    );
  }
  return false;
}

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function withExponentialBackoff<T>(
  fn: (attempt: number) => Promise<T>,
  options: RetryOptions = {}
): Promise<{ result: T; attempts: number; retryCount: number }> {
  const maxAttempts = options.maxAttempts ?? 4;
  const baseDelayMs = options.baseDelayMs ?? 150;
  const maxDelayMs = options.maxDelayMs ?? 2_000;
  const jitterMs = options.jitterMs ?? 50;
  const sleep = options.sleepFn ?? defaultSleep;

  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await fn(attempt);
      return {
        result,
        attempts: attempt,
        retryCount: attempt - 1,
      };
    } catch (err) {
      lastError = err;
      if (attempt >= maxAttempts || !isRetryableError(err)) {
        throw err;
      }

      const headerDelay =
        err instanceof ConnectorHttpError ? err.retryAfterMs : undefined;
      const expDelay = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
      const jitter = jitterMs > 0 ? Math.floor(Math.random() * jitterMs) : 0;
      const delayMs = headerDelay ?? expDelay + jitter;

      options.onRetry?.(attempt, delayMs, err);
      await sleep(delayMs);
    }
  }

  throw lastError;
}
