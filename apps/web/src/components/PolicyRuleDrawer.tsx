import { useEffect, useState } from "react";
import { Scale, ShieldCheck, X } from "lucide-react";
import { api, type PolicyRuleRecord } from "../lib/api";

export type PolicyDrawerMode =
  | { kind: "inspect"; rule: PolicyRuleRecord }
  | { kind: "create" };

interface PolicyRuleDrawerProps {
  mode: PolicyDrawerMode | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const ACTION_OPTIONS: Array<{
  value: PolicyRuleRecord["requiredAction"];
  label: string;
}> = [
  { value: "DELETE", label: "DELETE (Erase)" },
  { value: "ANONYMIZE", label: "ANONYMIZE (Anonymize & Retain)" },
  { value: "REDACT", label: "REDACT (Strip PII & Keep Context)" },
  { value: "RETAIN", label: "RETAIN (Legal Hold / Statutory)" },
];

export function PolicyRuleDrawer({ mode, onClose, onSaved }: PolicyRuleDrawerProps) {
  const isCreate = mode?.kind === "create";
  const inspectedRule = mode?.kind === "inspect" ? mode.rule : null;

  const [ruleId, setRuleId] = useState("");
  const [dataCategory, setDataCategory] = useState("");
  const [conditionText, setConditionText] = useState("");
  const [requiredAction, setRequiredAction] =
    useState<PolicyRuleRecord["requiredAction"]>("DELETE");
  const [legalBasis, setLegalBasis] = useState("GDPR Art. 17(1)");
  const [requiresApproval, setRequiresApproval] = useState(false);
  const [isActive, setIsActive] = useState(true);

  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    if (mode?.kind === "inspect") {
      const r = mode.rule;
      setRuleId(r.ruleId);
      setDataCategory(r.dataCategory);
      setConditionText(r.conditionText);
      setRequiredAction(r.requiredAction);
      setLegalBasis(r.legalBasis);
      setRequiresApproval(r.requiresApproval);
      setIsActive(r.isActive);
    } else if (mode?.kind === "create") {
      setRuleId("");
      setDataCategory("");
      setConditionText("");
      setRequiredAction("DELETE");
      setLegalBasis("GDPR Art. 17(1)");
      setRequiresApproval(false);
      setIsActive(true);
    }
  }, [mode]);

  useEffect(() => {
    if (!mode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, onClose]);

  if (!mode) return null;

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dataCategory.trim() || !conditionText.trim()) {
      setError("Data Category and Condition are required.");
      return;
    }

    setSaving(true);
    setError(null);
    try {
      await api.createPolicy({
        ruleId: ruleId.trim() || undefined,
        dataCategory: dataCategory.trim().toUpperCase(),
        conditionText: conditionText.trim(),
        requiredAction,
        legalBasis: legalBasis.trim() || "GDPR Art. 17(1)",
        requiresApproval,
        isActive,
      });
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create policy rule");
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateInspected = async (
    patch: Partial<Omit<PolicyRuleRecord, "ruleId">>
  ) => {
    if (!inspectedRule) return;
    setSaving(true);
    setError(null);
    try {
      await api.updatePolicy(inspectedRule.ruleId, patch);
      if (patch.requiresApproval !== undefined) {
        setRequiresApproval(patch.requiresApproval);
      }
      if (patch.isActive !== undefined) {
        setIsActive(patch.isActive);
      }
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update policy rule");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={isCreate ? "Create Policy Rule" : "Inspect Policy Rule"}
    >
      <div
        className="fixed inset-0 bg-[#0B0F17]/30 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="relative z-10 flex h-full w-full max-w-[480px] flex-col border-l border-[var(--uv-border)] bg-[var(--uv-card)] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--uv-border)] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[var(--uv-ink)]">
              <Scale className="h-4 w-4" />
            </div>
            <div>
              <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
                {isCreate ? "New Governance Rule" : "Policy Gatekeeper Rule"}
              </p>
              <h2 className="font-mono text-[1rem] font-semibold text-[var(--uv-ink)]">
                {isCreate ? "Add Retention / Erasure Rule" : inspectedRule?.ruleId}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[7px] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        {isCreate ? (
          <form
            id="policy-create-form"
            onSubmit={handleCreate}
            className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
          >
            <div>
              <label
                htmlFor="rule-id"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Rule ID (optional)
              </label>
              <input
                id="rule-id"
                type="text"
                value={ruleId}
                onChange={(e) => setRuleId(e.target.value)}
                placeholder="e.g. DPDP-RET-16 (auto-assigned if blank)"
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="rule-category"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Data Category / Target
              </label>
              <input
                id="rule-category"
                type="text"
                value={dataCategory}
                onChange={(e) => setDataCategory(e.target.value)}
                placeholder="e.g. BILLING_INVOICE"
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="rule-condition"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Matching Condition
              </label>
              <input
                id="rule-condition"
                type="text"
                value={conditionText}
                onChange={(e) => setConditionText(e.target.value)}
                placeholder="e.g. Within statutory 7-yr retention"
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="rule-action"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Required Action
              </label>
              <select
                id="rule-action"
                value={requiredAction}
                onChange={(e) =>
                  setRequiredAction(e.target.value as PolicyRuleRecord["requiredAction"])
                }
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              >
                {ACTION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="rule-basis"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Legal Basis / Statutory Citation
              </label>
              <input
                id="rule-basis"
                type="text"
                value={legalBasis}
                onChange={(e) => setLegalBasis(e.target.value)}
                placeholder="GDPR Art. 17(1) / DPDP Sec. 12 / CCPA 1798.105"
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>

            <div className="space-y-2.5 rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3.5">
              <label className="flex cursor-pointer items-center justify-between gap-3 text-[0.8125rem] text-[var(--uv-ink)]">
                <span>Require DPO HITL approval before execution</span>
                <input
                  type="checkbox"
                  checked={requiresApproval}
                  onChange={(e) => setRequiresApproval(e.target.checked)}
                  className="h-4 w-4 accent-[var(--uv-ink)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 text-[0.8125rem] text-[var(--uv-ink)]">
                <span>Enable rule immediately</span>
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4 accent-[var(--uv-ink)]"
                />
              </label>
            </div>

            {error && (
              <div className="rounded-[7px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
                {error}
              </div>
            )}
          </form>
        ) : (
          <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
            <div className="space-y-2 rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
                  Statutory Citation
                </span>
                <span className="rounded-full border border-[var(--uv-border)] bg-white px-2.5 py-0.5 font-mono text-[0.6875rem] font-medium text-[var(--uv-ink)]">
                  {requiredAction}
                </span>
              </div>
              <p className="text-[0.875rem] font-semibold text-[var(--uv-ink)]">
                {legalBasis}
              </p>
              <p className="text-[0.8125rem] text-[var(--uv-ink-soft)]">
                Condition: <span className="font-medium text-[var(--uv-ink)]">{conditionText}</span>
              </p>
            </div>

            <div className="space-y-2.5 rounded-[8px] border border-[var(--uv-border)] p-4">
              <div className="flex items-center gap-2 text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                <ShieldCheck className="h-4 w-4 text-[var(--uv-emerald)]" />
                <span>Gatekeeper Enforcement Controls</span>
              </div>

              <label className="flex cursor-pointer items-center justify-between gap-3 pt-1 text-[0.8125rem] text-[var(--uv-ink-soft)]">
                <span>Require DPO HITL approval</span>
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={requiresApproval}
                  onChange={(e) =>
                    void handleUpdateInspected({ requiresApproval: e.target.checked })
                  }
                  className="h-4 w-4 accent-[var(--uv-ink)]"
                />
              </label>

              <label className="flex cursor-pointer items-center justify-between gap-3 text-[0.8125rem] text-[var(--uv-ink-soft)]">
                <span>Rule active in Policy Gatekeeper</span>
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={isActive}
                  onChange={(e) =>
                    void handleUpdateInspected({ isActive: e.target.checked })
                  }
                  className="h-4 w-4 accent-[var(--uv-ink)]"
                />
              </label>
            </div>

            <div>
              <p className="mb-1.5 text-[0.75rem] font-semibold uppercase tracking-wide text-[var(--uv-muted)]">
                Rule JSON Condition Payload
              </p>
              <pre className="overflow-x-auto rounded-[8px] border border-[var(--uv-border)] bg-[#0B0F17] p-4 font-mono text-[0.75rem] leading-relaxed text-[#E5E7EB]">
                {JSON.stringify(
                  {
                    ruleId,
                    dataCategory,
                    conditionText,
                    requiredAction,
                    requiresApproval,
                    legalBasis,
                    isActive,
                  },
                  null,
                  2
                )}
              </pre>
            </div>

            {error && (
              <div className="rounded-[7px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
                {error}
              </div>
            )}
          </div>
        )}

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--uv-border)] bg-[var(--uv-subtle)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[38px] items-center rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)]"
          >
            {isCreate ? "Cancel" : "Close"}
          </button>
          {isCreate && (
            <button
              type="submit"
              form="policy-create-form"
              disabled={saving}
              className="inline-flex min-h-[38px] items-center rounded-[7px] bg-[var(--uv-brand)] px-4 py-1.5 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
            >
              {saving ? "Creating..." : "Create Rule"}
            </button>
          )}
        </div>
      </aside>
    </div>
  );
}
