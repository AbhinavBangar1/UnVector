import { RotateCw } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

export function SigningKeysPage({ counts }: PageProps) {
  return (
    <AppShell
      breadcrumb="Governance / Signing Keys"
      title="Cryptographic Signing Keys"
      counts={counts}
      rightAction={
        <button
          type="button"
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
        >
          <RotateCw className="h-3.5 w-3.5" />
          <span>Rotate Key</span>
        </button>
      }
    >
      <div className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-6">
        <p className="text-[0.875rem] font-medium text-[var(--uv-ink)]">
          Cryptographic Signing Keys view initialized.
        </p>
        <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
          Active Ed25519 key card, Zero-PII HMAC pepper status, offline verification snippet,
          and key version history will render here.
        </p>
      </div>
    </AppShell>
  );
}
