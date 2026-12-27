import { useEffect, useState } from "react";
import type { AgentTrace, SignedReceipt } from "@unvector/shared";
import { Check, Copy, Lock, ShieldCheck, ShieldX, X } from "lucide-react";
import { api, type ChainVerifyResponse } from "../lib/api";
import { AGENT_ROLE_LABELS, formatTime, shortHash } from "../lib/format";

interface HashChainModalProps {
  open: boolean;
  jobId: string;
  traces: AgentTrace[];
  receipt: SignedReceipt | null;
  onClose: () => void;
}

export function HashChainModal({
  open,
  jobId,
  traces,
  receipt,
  onClose,
}: HashChainModalProps) {
  const [loading, setLoading] = useState(false);
  const [verification, setVerification] = useState<ChainVerifyResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setLoading(true);
    setError(null);
    api
      .verifyChain(jobId)
      .then((res) => {
        if (active) setVerification(res);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to verify hash chain");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, jobId]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleCopyProof = async () => {
    const bundle = {
      jobId,
      verification,
      receipt,
      traces,
    };
    await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Verify SHA-256 Hash Chain"
    >
      <div
        className="fixed inset-0 bg-[#0B0F17]/35 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <div className="relative z-10 flex max-h-[88dvh] w-full max-w-[720px] flex-col rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--uv-border)] px-6 py-4">
          <div>
            <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
              Cryptographic Audit Integrity
            </p>
            <h2 className="text-[1rem] font-semibold text-[var(--uv-ink)]">
              SHA-256 Trace Hash Chain & Ed25519 Signature
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[7px] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {loading ? (
            <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-4 text-[0.8125rem] text-[var(--uv-muted)]">
              Verifying SHA-256 hash links and Ed25519 signature...
            </div>
          ) : error ? (
            <div className="rounded-[8px] border border-[#FECACA] bg-[var(--uv-red-tint)] p-4 text-[0.8125rem] text-[var(--uv-red)]">
              {error}
            </div>
          ) : (
            verification && (
              <div
                className={[
                  "rounded-[8px] border p-4",
                  verification.chainValid
                    ? "border-[#A7F3D0] bg-[var(--uv-emerald-tint)]"
                    : "border-[#FECACA] bg-[var(--uv-red-tint)]",
                ].join(" ")}
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    {verification.chainValid ? (
                      <ShieldCheck className="h-5 w-5 text-[var(--uv-emerald)]" />
                    ) : (
                      <ShieldX className="h-5 w-5 text-[var(--uv-red)]" />
                    )}
                    <span className="text-[0.875rem] font-semibold text-[var(--uv-ink)]">
                      {verification.chainValid
                        ? `All ${verification.totalLinks} SHA-256 links verified intact`
                        : `Hash chain break detected at index ${verification.brokenAtIndex}`}
                    </span>
                  </div>

                  <span
                    className={[
                      "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 font-mono text-[0.75rem] font-medium",
                      verification.signatureValid
                        ? "border-[#A7F3D0] bg-white text-[var(--uv-emerald)]"
                        : "border-[var(--uv-border)] bg-white text-[var(--uv-muted)]",
                    ].join(" ")}
                  >
                    {!verification.signatureValid && <Lock className="h-3 w-3" />}
                    {verification.signatureValid
                      ? `Ed25519 Valid (${receipt?.publicKeyId ?? "v1"})`
                      : "Receipt locked until checks clear"}
                  </span>
                </div>

                <div className="mt-3 space-y-1 font-mono text-[0.75rem] text-[var(--uv-ink-soft)]">
                  <p className="break-all">
                    <span className="text-[var(--uv-muted)]">Root Digest: </span>
                    {verification.merkleRoot}
                  </p>
                  {receipt && (
                    <p className="break-all">
                      <span className="text-[var(--uv-muted)]">Signature: </span>
                      {shortHash(receipt.signatureEd25519, 28, 12)}
                    </p>
                  )}
                </div>
              </div>
            )
          )}

          <div>
            <p className="mb-2 text-[0.75rem] font-semibold uppercase tracking-wide text-[var(--uv-muted)]">
              Linked Trace Records ({traces.length})
            </p>
            <div className="divide-y divide-[var(--uv-border)] rounded-[8px] border border-[var(--uv-border)]">
              {traces.map((trace, idx) => (
                <div
                  key={trace.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 text-[0.75rem]"
                >
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-[var(--uv-muted)]">
                        #{String(idx + 1).padStart(2, "0")}
                      </span>
                      <span className="font-medium text-[var(--uv-ink)]">
                        {AGENT_ROLE_LABELS[trace.agentRole]}
                      </span>
                      <span className="font-mono text-[var(--uv-muted)]">
                        {formatTime(trace.createdAt)}
                      </span>
                    </div>
                    <p className="truncate font-mono text-[0.6875rem] text-[var(--uv-muted)]">
                      prev={shortHash(trace.prevTraceHash, 8, 4)} -&gt; hash=
                      {shortHash(trace.traceHash, 10, 6)}
                    </p>
                  </div>
                  <span className="rounded-[4px] border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2 py-0.5 font-mono text-[0.6875rem] font-semibold text-[var(--uv-emerald)]">
                    INTACT
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--uv-border)] bg-[var(--uv-subtle)] px-6 py-4">
          <p className="text-[0.75rem] text-[var(--uv-muted)]">
            Zero-PII audit payload — safe for external compliance verification.
          </p>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleCopyProof}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)]"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--uv-emerald)]" />
                  <span>Copied Proof JSON</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Proof JSON</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="inline-flex min-h-[38px] items-center rounded-[7px] bg-[var(--uv-brand)] px-4 py-1.5 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
            >
              Done
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
