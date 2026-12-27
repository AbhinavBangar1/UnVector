import { Link } from "react-router-dom";
import { AppShell, type ShellCounts } from "../components/AppShell";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

export function ConsolePage({ counts }: PageProps) {
  return (
    <AppShell
      breadcrumb="Developers / Console"
      title="Developer Console"
      counts={counts}
      rightAction={
        <Link
          to="/docs"
          className="inline-flex min-h-[38px] items-center rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
        >
          View Docs
        </Link>
      }
    >
      <div className="mx-auto max-w-[1020px] rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-6">
        <p className="text-[0.875rem] font-medium text-[var(--uv-ink)]">
          Developer Console shell ready (`Metrics`, `Logs`, `API keys`, `Webhooks`, `MCP server`).
        </p>
        <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
          Next step implements the 5 tabbed Console views approved in Penpot (`12`–`16`).
        </p>
      </div>
    </AppShell>
  );
}
