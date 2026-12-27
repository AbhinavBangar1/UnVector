import { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Search } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import {
  PolicyRuleDrawer,
  type PolicyDrawerMode,
} from "../components/PolicyRuleDrawer";
import {
  api,
  type PoliciesResponse,
  type PolicyRuleRecord,
} from "../lib/api";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

type PolicyFilter = "ALL" | "ERASE" | "ANONYMIZE_RETAIN" | "HOLD_BLOCKED" | "GUARD";

function formatCategoryLabel(category: string): string {
  return category
    .toLowerCase()
    .split("_")
    .map((w) => (w ? w[0].toUpperCase() + w.slice(1) : ""))
    .join(" ");
}

function getActionBadge(rule: PolicyRuleRecord): {
  label: string;
  className: string;
} {
  if (rule.dataCategory === "BACKUP_ARCHIVE") {
    return {
      label: "GUARD_90D",
      className:
        "border-[#BFDBFE] bg-[var(--uv-blue-tint)] text-[var(--uv-blue)]",
    };
  }
  switch (rule.requiredAction) {
    case "DELETE":
      return {
        label: "ERASE",
        className:
          "border-[#A7F3D0] bg-[var(--uv-emerald-tint)] text-[var(--uv-emerald)]",
      };
    case "ANONYMIZE":
    case "REDACT":
      return {
        label: "ANONYMIZE_RETAIN",
        className:
          "border-[#BFDBFE] bg-[var(--uv-blue-tint)] text-[var(--uv-blue)]",
      };
    case "RETAIN":
      return {
        label: "HOLD_BLOCKED",
        className:
          "border-[#FCD34D] bg-[var(--uv-amber-tint)] text-[var(--uv-amber)]",
      };
  }
}

export function PoliciesPage({ counts, onRefreshCounts }: PageProps) {
  const [data, setData] = useState<PoliciesResponse>({
    rules: [],
    counts: {
      total: 0,
      active: 0,
      erase: 0,
      anonymizeRetain: 0,
      holdBlocked: 0,
    },
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<PolicyFilter>("ALL");
  const [search, setSearch] = useState("");
  const [togglingRuleId, setTogglingRuleId] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<PolicyDrawerMode | null>(null);

  const fetchPolicies = useCallback(async () => {
    setError(null);
    try {
      const res = await api.listPolicies();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load policy rules");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchPolicies();
  }, [fetchPolicies]);

  const guardCount = useMemo(
    () => data.rules.filter((r) => r.dataCategory === "BACKUP_ARCHIVE").length,
    [data.rules]
  );

  const filteredRules = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.rules.filter((rule) => {
      if (filter === "ERASE" && rule.requiredAction !== "DELETE") return false;
      if (
        filter === "ANONYMIZE_RETAIN" &&
        rule.requiredAction !== "ANONYMIZE" &&
        rule.requiredAction !== "REDACT"
      ) {
        return false;
      }
      if (
        filter === "HOLD_BLOCKED" &&
        (rule.requiredAction !== "RETAIN" || rule.dataCategory === "BACKUP_ARCHIVE")
      ) {
        return false;
      }
      if (filter === "GUARD" && rule.dataCategory !== "BACKUP_ARCHIVE") {
        return false;
      }

      if (!q) return true;
      return `${rule.ruleId} ${rule.dataCategory} ${rule.conditionText} ${rule.legalBasis}`
        .toLowerCase()
        .includes(q);
    });
  }, [data.rules, filter, search]);

  const handleToggleRule = async (
    e: React.MouseEvent,
    rule: PolicyRuleRecord
  ) => {
    e.stopPropagation();
    setTogglingRuleId(rule.ruleId);
    setError(null);
    try {
      await api.updatePolicy(rule.ruleId, { isActive: !rule.isActive });
      await fetchPolicies();
      await onRefreshCounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update policy rule");
    } finally {
      setTogglingRuleId(null);
    }
  };

  const filterButtons: Array<{
    key: PolicyFilter;
    label: string;
    count: number;
  }> = [
    { key: "ALL", label: "All", count: data.counts.total },
    { key: "ERASE", label: "Erase", count: data.counts.erase },
    {
      key: "ANONYMIZE_RETAIN",
      label: "Anonymize & Retain",
      count: data.counts.anonymizeRetain,
    },
    {
      key: "HOLD_BLOCKED",
      label: "Legal Hold",
      count: Math.max(0, data.counts.holdBlocked - guardCount),
    },
    { key: "GUARD", label: "Re-Population Guard", count: guardCount },
  ];

  return (
    <AppShell
      breadcrumb="Governance / Policy Rules"
      title="Policy & Retention Rules"
      counts={counts}
      rightAction={
        <button
          type="button"
          onClick={() => setDrawerMode({ kind: "create" })}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
        >
          <Plus className="h-4 w-4" />
          <span>Add Rule</span>
        </button>
      }
    >
      <div className="space-y-4">
        {/* Summary Filter Pills + Search */}
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {filterButtons.map((btn) => {
              const active = filter === btn.key;
              return (
                <button
                  key={btn.key}
                  type="button"
                  onClick={() => setFilter(btn.key)}
                  className={[
                    "inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 py-1 text-[0.75rem] font-medium transition-colors",
                    active
                      ? "border-[var(--uv-brand)] bg-[var(--uv-brand)] text-white"
                      : "border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[var(--uv-ink-soft)] hover:border-[var(--uv-border-strong)] hover:text-[var(--uv-ink)]",
                  ].join(" ")}
                >
                  <span>{btn.label}</span>
                  <span
                    className={[
                      "font-mono text-[0.6875rem]",
                      active ? "text-white/80" : "text-[var(--uv-muted)]",
                    ].join(" ")}
                  >
                    ({btn.count})
                  </span>
                </button>
              );
            })}
          </div>

          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--uv-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search rule ID or basis..."
              aria-label="Search policy rules"
              className="h-[36px] w-full min-w-[210px] rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] pl-8 pr-3 text-[0.8125rem] text-[var(--uv-ink)] sm:w-[240px]"
            />
          </div>
        </section>

        {error && (
          <div className="rounded-[8px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-4 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
            {error}
          </div>
        )}

        {/* Policy Rules Registry Table */}
        <section className="overflow-hidden rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)]">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-left">
              <thead>
                <tr className="border-b border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[0.6875rem] font-semibold uppercase tracking-[0.05em] text-[var(--uv-muted)]">
                  <th className="px-5 py-3">Rule ID</th>
                  <th className="px-4 py-3">Data Category / Target</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Legal Basis</th>
                  <th className="px-4 py-3">HITL Required</th>
                  <th className="px-5 py-3 text-right">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-8 text-center text-[var(--uv-muted)]">
                      Loading policy & retention rules...
                    </td>
                  </tr>
                ) : filteredRules.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-5 py-10 text-center text-[var(--uv-muted)]">
                      No policy rules match the current filter.
                    </td>
                  </tr>
                ) : (
                  filteredRules.map((rule) => {
                    const actionMeta = getActionBadge(rule);
                    return (
                      <tr
                        key={rule.ruleId}
                        onClick={() => setDrawerMode({ kind: "inspect", rule })}
                        className="cursor-pointer transition-colors hover:bg-[var(--uv-subtle)]/65"
                      >
                        <td className="px-5 py-3.5">
                          <span className="rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2 py-0.5 font-mono text-[0.75rem] font-medium text-[var(--uv-ink)]">
                            {rule.ruleId}
                          </span>
                        </td>
                        <td className="px-4 py-3.5">
                          <p className="font-medium text-[var(--uv-ink)]">
                            {formatCategoryLabel(rule.dataCategory)}
                          </p>
                          <p className="mt-0.5 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                            {rule.dataCategory} · {rule.conditionText}
                          </p>
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={[
                              "inline-flex items-center rounded-full border px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold",
                              actionMeta.className,
                            ].join(" ")}
                          >
                            {actionMeta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-[var(--uv-ink-soft)]">
                          {rule.legalBasis}
                        </td>
                        <td className="px-4 py-3.5">
                          {rule.requiresApproval ? (
                            <span className="rounded-full border border-[#FCD34D] bg-[var(--uv-amber-tint)] px-2.5 py-0.5 text-[0.75rem] font-medium text-[var(--uv-amber)]">
                              Yes
                            </span>
                          ) : (
                            <span className="text-[0.75rem] text-[var(--uv-muted)]">
                              No
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            role="switch"
                            aria-checked={rule.isActive}
                            aria-label={`Toggle ${rule.ruleId}`}
                            disabled={togglingRuleId === rule.ruleId}
                            onClick={(e) => handleToggleRule(e, rule)}
                            className="inline-flex min-h-[40px] min-w-[44px] items-center justify-end disabled:opacity-50"
                          >
                            <span
                              className={[
                                "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors",
                                rule.isActive
                                  ? "bg-[var(--uv-emerald)]"
                                  : "bg-[#D1D5DB]",
                              ].join(" ")}
                            >
                              <span
                                className={[
                                  "inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform",
                                  rule.isActive ? "translate-x-4.5" : "translate-x-1",
                                ].join(" ")}
                              />
                            </span>
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <PolicyRuleDrawer
        mode={drawerMode}
        onClose={() => setDrawerMode(null)}
        onSaved={async () => {
          await fetchPolicies();
          await onRefreshCounts();
        }}
      />
    </AppShell>
  );
}
