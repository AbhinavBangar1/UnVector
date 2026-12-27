import { useParams } from "react-router-dom";
import { AppShell, type ShellCounts } from "../components/AppShell";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

export function RequestsPage({ counts }: PageProps) {
  const { id } = useParams<{ id?: string }>();

  return (
    <AppShell
      breadcrumb="Workspace / Requests"
      title="Erasure Requests"
      counts={counts}
      rightAction={
        <button
          type="button"
          className="inline-flex min-h-[38px] items-center rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
        >
          Reset Demo Data
        </button>
      }
    >
      <div className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-6">
        <p className="text-[0.875rem] font-medium text-[var(--uv-ink)]">
          Erasure Requests workspace ready{id ? ` (Job ${id})` : ""}.
        </p>
        <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
          App shell and navigation foundation active. Next step implements the full erasure
          pipeline, live agent trace log, and outcome actions.
        </p>
      </div>
    </AppShell>
  );
}
