import { Plus } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

export function IntegrationsPage({ counts }: PageProps) {
  return (
    <AppShell
      breadcrumb="Workspace / Integrations"
      title="Data Source Integrations"
      counts={counts}
      rightAction={
        <button
          type="button"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
        >
          <Plus className="h-4 w-4" />
          <span>Connect Data Source</span>
        </button>
      }
    >
      <div className="mx-auto max-w-[860px] rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-6">
        <p className="text-[0.875rem] font-medium text-[var(--uv-ink)]">
          Data Source Integrations initialized (Minimal v2 layout).
        </p>
        <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
          Connected stores, emerald toggle switches, and Configure drawer will render here.
        </p>
      </div>
    </AppShell>
  );
}
