import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

export function HistoryPage({ counts }: PageProps) {
  return (
    <AppShell
      breadcrumb="Workspace / History"
      title="Request History"
      counts={counts}
      rightAction={
        <Link
          to="/"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
        >
          <Plus className="h-4 w-4" />
          <span>New Erasure Request</span>
        </Link>
      }
    >
      <div className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-6">
        <p className="text-[0.875rem] font-medium text-[var(--uv-ink)]">
          Request History view initialized.
        </p>
        <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
          KPI summary cards, search/filter bar, and certificate audit table will render here.
        </p>
      </div>
    </AppShell>
  );
}
