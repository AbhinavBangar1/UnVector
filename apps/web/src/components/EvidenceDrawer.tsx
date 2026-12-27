import { useEffect, useState } from "react";
import type { DagNode, QuarantineItem } from "@unvector/shared";
import { AlertTriangle, CheckCircle2, ShieldAlert, X } from "lucide-react";
import type { JobSnapshot } from "../lib/api";
import { api } from "../lib/api";
import { CONNECTOR_LABELS, shortHash } from "../lib/format";
import { ConnectorLogo } from "./ConnectorLogo";

export type EvidenceDrawerTarget =
  | { kind: "quarantine"; node: DagNode; item?: QuarantineItem }
  | { kind: "approval"; nodes: DagNode[]; focusNodeId?: string };

interface EvidenceDrawerProps {
  jobId: string;
  target: EvidenceDrawerTarget | null;
  onClose: () => void;
  onUpdated: (snapshot: JobSnapshot) => void;
}

export function EvidenceDrawer({
  jobId,
  target,
  onClose,
  onUpdated,
}: EvidenceDrawerProps) {
  const [resolutionNote, setResolutionNote] = useState(
    "Force segment compaction & adversarial verification"
  );
  const [approverEmail, setApproverEmail] = useState("dpo@acmecorp.com");
  const [overrideHolds, setOverrideHolds] = useState(false);
  const [busy, setBusy] = useState<"retry" | "force" | "approve" | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setBusy(null);
    setOverrideHolds(false);
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [target, onClose]);

  if (!target) return null;

  const handleQuarantineRetry = async (overrideChaos: boolean) => {
    if (target.kind !== "quarantine") return;
    setBusy(overrideChaos ? "force" : "retry");
    setError(null);
    try {
      const updated = await api.retryNode(jobId, target.node.id, {
        resolutionNote: resolutionNote.trim() || undefined,
        overrideChaos,
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Retry failed");
    } finally {
      setBusy(null);
    }
  };

  const handleApprove = async () => {
    if (target.kind !== "approval") return;
    setBusy("approve");
    setError(null);
    try {
      const updated = await api.approveJob(jobId, {
        approverIdentifier: approverEmail.trim() || "dpo@acmecorp.com",
        approveNodeIds: target.nodes.map((n) => n.id),
        overrideHolds,
      });
      onUpdated(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Approval failed");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={
        target.kind === "quarantine"
          ? "Quarantine Evidence Drawer"
          : "Policy Approval Evidence Drawer"
      }
    >
      <div
        className="fixed inset-0 bg-[#0B0F17]/30 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="relative z-10 flex h-full w-full max-w-[520px] flex-col border-l border-[var(--uv-border)] bg-[var(--uv-card)] shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--uv-border)] px-6 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              {target.kind === "quarantine" ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FECACA] bg-[var(--uv-red-tint)] px-2 py-0.5 text-[0.75rem] font-medium text-[var(--uv-red)]">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  Failed Verification Evidence
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#FCD34D] bg-[var(--uv-amber-tint)] px-2 py-0.5 text-[0.75rem] font-medium text-[var(--uv-amber)]">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  DPO Policy Sign-Off Required
                </span>
              )}
            </div>
            <h2 className="mt-1.5 text-[1rem] font-semibold text-[var(--uv-ink)]">
              {target.kind === "quarantine"
                ? `${CONNECTOR_LABELS[target.node.storeType]} · ${target.node.entityName}`
                : `Pending Governance Decisions (${target.nodes.length})`}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-[7px] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
            aria-label="Close evidence drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Drawer Body */}
        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {target.kind === "quarantine" ? (
            <>
              <div className="flex items-center justify-between rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-3.5 py-3">
                <div className="flex items-center gap-2.5">
                  <ConnectorLogo type={target.node.storeType} size={20} />
                  <div>
                    <p className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      {CONNECTOR_LABELS[target.node.storeType]}
                    </p>
                    <p className="font-mono text-[0.75rem] text-[var(--uv-muted)]">
                      Target: {target.node.entityName}
                    </p>
                  </div>
                </div>
                <span className="rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2 py-0.5 font-mono text-[0.75rem] text-[var(--uv-ink-soft)]">
                  Executor: HTTP 200 OK
                </span>
              </div>

              <div className="space-y-2 rounded-[8px] border border-[#FECACA] bg-[var(--uv-red-tint)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[0.75rem] font-semibold text-[var(--uv-red)]">
                    {target.item?.failureCode ?? "STALE_VECTOR_RESIDUAL"}
                  </span>
                  {target.item?.similarityScore != null && (
                    <span className="rounded-[4px] border border-[#FECACA] bg-white px-2 py-0.5 font-mono text-[0.75rem] font-semibold text-[var(--uv-red)]">
                      Cosine score {target.item.similarityScore.toFixed(3)}
                    </span>
                  )}
                </div>
                <p className="text-[0.8125rem] leading-relaxed text-[#7F1D1D]">
                  {target.item?.diagnosticSummary ??
                    "Adversarial verification probe detected unpurged residual records despite executor acknowledgment."}
                </p>
                <div className="flex flex-wrap gap-3 pt-1 font-mono text-[0.75rem] text-[#991B1B]">
                  <span>Residuals: {target.item?.residualCount ?? 1}</span>
                  <span>Node: {shortHash(target.node.id, 8, 4)}</span>
                  <span>PII Logged: 0 Bytes</span>
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-[0.75rem] font-semibold uppercase tracking-wide text-[var(--uv-muted)]">
                  Redacted Snippet Preview (Zero Raw PII)
                </p>
                <div className="rounded-[7px] border border-[var(--uv-border)] bg-[#0B0F17] p-3 font-mono text-[0.75rem] leading-relaxed text-[#E5E7EB]">
                  {`{ "segment_state": "unmerged_replica", "entity": "${target.node.entityName}", "subject_hash_match": true, "snippet": "[REDACTED_PII_RESIDUAL_DETECTED]" }`}
                </div>
              </div>

              <div>
                <label
                  htmlFor="quarantine-note"
                  className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
                >
                  Operator Audit Note (recorded in SHA-256 trace)
                </label>
                <textarea
                  id="quarantine-note"
                  rows={3}
                  value={resolutionNote}
                  onChange={(e) => setResolutionNote(e.target.value)}
                  className="w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-2 text-[0.8125rem] text-[var(--uv-ink)]"
                  placeholder="Optional reason for hard compaction or purge..."
                />
              </div>
            </>
          ) : (
            <>
              <div className="space-y-2.5">
                {target.nodes.map((node) => {
                  const isFocused = target.focusNodeId === node.id;
                  return (
                    <div
                      key={node.id}
                      className={[
                        "rounded-[8px] border p-3.5",
                        isFocused
                          ? "border-[var(--uv-amber)] bg-[var(--uv-amber-tint)]/60"
                          : "border-[var(--uv-border)] bg-[var(--uv-subtle)]",
                      ].join(" ")}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ConnectorLogo type={node.storeType} size={18} />
                          <span className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                            {CONNECTOR_LABELS[node.storeType]} ·{" "}
                            <span className="font-mono">{node.entityName}</span>
                          </span>
                        </div>
                        <span className="rounded-[4px] border border-[#FCD34D] bg-[var(--uv-amber-tint)] px-2 py-0.5 font-mono text-[0.6875rem] font-semibold text-[var(--uv-amber)]">
                          {node.policyAction}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-[var(--uv-ink-soft)]">
                        {node.policyReason}
                      </p>
                      <div className="mt-2 flex flex-wrap gap-3 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                        <span>Records: {node.recordCount}</span>
                        <span>Key: {shortHash(node.idempotencyKey, 10, 4)}</span>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div>
                <label
                  htmlFor="dpo-approver"
                  className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
                >
                  Authorizing DPO Identifier (hashed in RAM — never persisted raw)
                </label>
                <input
                  id="dpo-approver"
                  type="text"
                  value={approverEmail}
                  onChange={(e) => setApproverEmail(e.target.value)}
                  className="w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-2 text-[0.8125rem] text-[var(--uv-ink)]"
                  placeholder="dpo@acmecorp.com"
                />
              </div>

              {target.nodes.some((n) => n.policyAction === "HOLD_BLOCKED") && (
                <label className="flex cursor-pointer items-start gap-2.5 rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3 text-[0.8125rem] text-[var(--uv-ink-soft)]">
                  <input
                    type="checkbox"
                    checked={overrideHolds}
                    onChange={(e) => setOverrideHolds(e.target.checked)}
                    className="mt-0.5 h-4 w-4 rounded border-[var(--uv-border-strong)] accent-[var(--uv-ink)]"
                  />
                  <span>
                    <strong className="font-medium text-[var(--uv-ink)]">
                      Override active Legal Holds
                    </strong>{" "}
                    — leave unchecked to preserve legal hold records as HELD while executing
                    approved deletions and tax anonymizations.
                  </span>
                </label>
              )}
            </>
          )}

          {error && (
            <div className="rounded-[7px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
              {error}
            </div>
          )}
        </div>

        {/* Drawer Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[var(--uv-border)] bg-[var(--uv-subtle)] px-6 py-4">
          {target.kind === "quarantine" ? (
            <>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleQuarantineRetry(false)}
                className="inline-flex min-h-[40px] items-center rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)] disabled:opacity-50"
              >
                {busy === "retry" ? "Retrying..." : "Retry Standard Delete"}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => handleQuarantineRetry(true)}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-4 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {busy === "force" ? "Compacting & Verifying..." : "Force Compact & Purge"}
                </span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={onClose}
                disabled={busy !== null}
                className="inline-flex min-h-[40px] items-center rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={handleApprove}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-4 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
              >
                <CheckCircle2 className="h-4 w-4" />
                <span>
                  {busy === "approve" ? "Executing DAG..." : "Confirm DPO Sign-Off"}
                </span>
              </button>
            </>
          )}
        </div>
      </aside>
    </div>
  );
}
