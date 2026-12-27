import { Plus } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

export function PoliciesPage({ counts }: PageProps) {
  return (
    <AppShell
      breadcrumb="Governance / Policy Rules"
      title="Policy & Retention Rules"
      counts={counts}
      rightAction={
        <button
          type="button"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
        >
          <Plus className="h-4 w-4" />
          <span>Add Rule</span>
        </button>
      }
    >
      <div className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-6">
        <p className="text-[0.875rem] font-medium text-[var(--uv-ink)]">
          Policy & Retention Rules view initialized.
        </p>
        <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
          Filter bar, rules registry table, and policy condition inspector will render here.
        </p>
      </div>
    </AppShell>
  );
}
