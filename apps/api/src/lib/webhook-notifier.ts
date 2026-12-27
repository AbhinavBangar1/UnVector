import crypto from "node:crypto";
import { env } from "../config/env.js";
import type { JobSnapshot } from "../engine/ledger-store.js";
import { logger } from "./logger.js";

/**
 * Computes `sha256=<hex>` HMAC signature for outbound UnVector webhook payloads.
 */
export function signWebhookPayload(rawBody: string, secret = env.UNVECTOR_WEBHOOK_SECRET): string {
  const digest = crypto
    .createHmac("sha256", secret)
    .update(rawBody, "utf8")
    .digest("hex");
  return `sha256=${digest}`;
}

/**
 * Best-effort outbound webhook notification when a job with `webhookUrl`
 * reaches `POLICY_GATED` / `QUARANTINED` (`erasure.needs_action`) or `CERTIFIED` (`erasure.completed`).
 * Never throws; delivery failures are logged without raw PII.
 */
export async function notifyJobWebhook(snapshot: JobSnapshot): Promise<void> {
  const url = snapshot.job.webhookUrl;
  if (!url) return;

  const { state } = snapshot.job;
  if (state !== "POLICY_GATED" && state !== "QUARANTINED" && state !== "CERTIFIED") {
    return;
  }

  const event = state === "CERTIFIED" ? "erasure.completed" : "erasure.needs_action";
  const mappedStatus =
    state === "CERTIFIED"
      ? "COMPLETED"
      : state === "QUARANTINED"
        ? "FAILED_CHECK"
        : "NEEDS_ACTION";

  const payload = JSON.stringify({
    event,
    job_id: snapshot.job.id,
    subject_hash: snapshot.job.subjectHash,
    origin: snapshot.job.origin ?? "UI",
    status: mappedStatus,
    certificate_unlocked: state === "CERTIFIED",
    timestamp: new Date().toISOString(),
  });

  const signature = signWebhookPayload(payload);

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-UnVector-Signature": signature,
        "X-UnVector-Event": event,
      },
      body: payload,
      signal: AbortSignal.timeout(5000),
    });

    if (!res.ok) {
      logger.warn(
        { jobId: snapshot.job.id, status: res.status },
        "Outbound webhook endpoint returned non-2xx status"
      );
    }
  } catch (err) {
    logger.warn(
      {
        jobId: snapshot.job.id,
        err: err instanceof Error ? err.message : "unknown_error",
      },
      "Outbound webhook delivery failed (ignored)"
    );
  }
}
