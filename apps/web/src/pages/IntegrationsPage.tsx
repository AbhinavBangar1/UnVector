import { useCallback, useEffect, useState } from "react";
import type { ConnectorType } from "@unvector/shared";
import { Plus } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import {
  ConnectorDrawer,
  type ConnectorDrawerMode,
} from "../components/ConnectorDrawer";
import { ConnectorLogo } from "../components/ConnectorLogo";
import { api, type PublicIntegration } from "../lib/api";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

const MINIMAL_BRAND_NAMES: Partial<Record<ConnectorType, string>> = {
  POSTGRES: "Supabase",
  UPSTASH_VECTOR: "Upstash",
  HUBSPOT_CRM: "HubSpot",
  R2_LOGS: "Cloudflare R2",
  STRIPE: "Stripe",
  POSTHOG: "PostHog",
  AWS_S3: "Amazon S3",
};

const FALLBACK_ROWS: PublicIntegration[] = [
  {
    id: "template-supabase",
    workspaceId: "default",
    name: "Supabase",
    connectorType: "POSTGRES",
    endpoint: null,
    lookupKey: "email",
    defaultPolicy: "ERASE",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
  {
    id: "template-upstash",
    workspaceId: "default",
    name: "Upstash",
    connectorType: "UPSTASH_VECTOR",
    endpoint: null,
    lookupKey: "subject_hash",
    defaultPolicy: "ERASE",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
  {
    id: "template-hubspot",
    workspaceId: "default",
    name: "HubSpot",
    connectorType: "HUBSPOT_CRM",
    endpoint: null,
    lookupKey: "email",
    defaultPolicy: "ERASE",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
  {
    id: "template-r2",
    workspaceId: "default",
    name: "Cloudflare R2",
    connectorType: "R2_LOGS",
    endpoint: null,
    lookupKey: "subject_hash",
    defaultPolicy: "ANONYMIZE_RETAIN",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
  {
    id: "template-stripe",
    workspaceId: "default",
    name: "Stripe",
    connectorType: "STRIPE",
    endpoint: null,
    lookupKey: "email",
    defaultPolicy: "ANONYMIZE_RETAIN",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
  {
    id: "template-posthog",
    workspaceId: "default",
    name: "PostHog",
    connectorType: "POSTHOG",
    endpoint: null,
    lookupKey: "user_id",
    defaultPolicy: "ANONYMIZE_RETAIN",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
  {
    id: "template-s3",
    workspaceId: "default",
    name: "Amazon S3",
    connectorType: "AWS_S3",
    endpoint: null,
    lookupKey: "subject_hash",
    defaultPolicy: "ERASE",
    credentialKeys: [],
    metadata: {},
    status: "DISABLED",
    lastLatencyMs: null,
    lastTestedAt: null,
    createdAt: "",
  },
];

function mergeWithSupportedConnectors(rows: PublicIntegration[]): PublicIntegration[] {
  const byType = new Map<ConnectorType, PublicIntegration>();
  const extras: PublicIntegration[] = [];
  for (const row of rows) {
    if (!byType.has(row.connectorType)) {
      byType.set(row.connectorType, row);
    } else {
      extras.push(row);
    }
  }
  const merged = FALLBACK_ROWS.map((tpl) => {
    const found = byType.get(tpl.connectorType);
    if (found) {
      byType.delete(tpl.connectorType);
      return found;
    }
    return tpl;
  });
  return [...merged, ...byType.values(), ...extras];
}

export function IntegrationsPage({ counts }: PageProps) {
  const [integrations, setIntegrations] = useState<PublicIntegration[]>([]);
  const [usingFallback, setUsingFallback] = useState(false);
  const [loading, setLoading] = useState(true);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [drawerMode, setDrawerMode] = useState<ConnectorDrawerMode | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadIntegrations = useCallback(async () => {
    setError(null);
    try {
      const res = await api.listIntegrations();
      setIntegrations(mergeWithSupportedConnectors(res.integrations));
      setUsingFallback(false);
    } catch (err) {
      setUsingFallback(true);
      setIntegrations((prev) =>
        prev.length > 0 ? prev : mergeWithSupportedConnectors([])
      );
      setError(
        err instanceof Error
          ? `${err.message} — showing connector preview until API & DB are running`
          : "API unavailable — showing connector preview"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadIntegrations();
  }, [loadIntegrations]);

  const handleToggle = async (item: PublicIntegration) => {
    const nextStatus = item.status === "DISABLED" ? "CONNECTED" : "DISABLED";
    if (usingFallback) {
      setIntegrations((prev) =>
        prev.map((row) =>
          row.id === item.id ? { ...row, status: nextStatus } : row
        )
      );
      return;
    }

    setTogglingId(item.id);
    setError(null);
    try {
      if (item.id.startsWith("template-")) {
        const res = await api.createIntegration({
          name: item.name,
          connectorType: item.connectorType,
          lookupKey: item.lookupKey,
          defaultPolicy: item.defaultPolicy,
          credentials: {},
          metadata: item.metadata,
        });
        setIntegrations((prev) =>
          prev.map((row) => (row.id === item.id ? res.integration : row))
        );
      } else {
        const res = await api.updateIntegration(item.id, { status: nextStatus });
        setIntegrations((prev) =>
          prev.map((row) => (row.id === item.id ? res.integration : row))
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update connector state");
    } finally {
      setTogglingId(null);
    }
  };

  return (
    <AppShell
      breadcrumb="Workspace / Integrations"
      title="Data Source Integrations"
      counts={counts}
      rightAction={
        <button
          type="button"
          onClick={() => setDrawerMode({ kind: "create" })}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
        >
          <Plus className="h-4 w-4" />
          <span>Connect Data Source</span>
        </button>
      }
    >
      <div className="mx-auto max-w-[860px] space-y-4">
        {error && (
          <div className="rounded-[8px] border border-[#FCD34D] bg-[var(--uv-amber-tint)] px-4 py-2.5 text-[0.8125rem] text-[#92400E]">
            {error}
          </div>
        )}

        {/* Minimal v2 Integrations Card (03b) */}
        <section
          aria-label="Available Data Source Integrations"
          className="overflow-hidden rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)]"
        >
          {loading ? (
            <div className="px-6 py-8 text-center text-[0.8125rem] text-[var(--uv-muted)]">
              Loading connected data sources...
            </div>
          ) : (
            <ul className="divide-y divide-[var(--uv-border)]">
              {integrations.map((item) => {
                const isEnabled = item.status !== "DISABLED";
                const brandName =
                  MINIMAL_BRAND_NAMES[item.connectorType] ?? item.name;

                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-4 px-6 py-4 transition-colors hover:bg-[var(--uv-subtle)]/55"
                  >
                    <div className="flex min-w-0 items-center gap-3.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)]">
                        <ConnectorLogo type={item.connectorType} size={22} />
                      </div>
                      <span className="truncate text-[0.9375rem] font-medium text-[var(--uv-ink)]">
                        {brandName}
                      </span>
                    </div>

                    <div className="flex shrink-0 items-center gap-3">
                      {isEnabled && (
                        <button
                          type="button"
                          onClick={() =>
                            setDrawerMode({ kind: "edit", integration: item })
                          }
                          className="inline-flex min-h-[36px] items-center rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
                        >
                          Configure
                        </button>
                      )}

                      <button
                        type="button"
                        role="switch"
                        aria-checked={isEnabled}
                        aria-label={`Toggle ${brandName}`}
                        disabled={togglingId === item.id}
                        onClick={() => handleToggle(item)}
                        className="inline-flex min-h-[44px] min-w-[48px] items-center justify-center disabled:opacity-50"
                      >
                        <span
                          className={[
                            "relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors",
                            isEnabled ? "bg-[var(--uv-emerald)]" : "bg-[#D1D5DB]",
                          ].join(" ")}
                        >
                          <span
                            className={[
                              "inline-block h-4 w-4 transform rounded-full bg-white shadow-sm transition-transform",
                              isEnabled ? "translate-x-6" : "translate-x-1",
                            ].join(" ")}
                          />
                        </span>
                      </button>
                    </div>
                  </li>
                );
              })}

              {/* Footer row */}
              <li className="bg-[var(--uv-subtle)]/50 px-6 py-4 text-[0.8125rem] font-medium text-[var(--uv-muted)]">
                + More integrations to come
              </li>
            </ul>
          )}
        </section>
      </div>

      <ConnectorDrawer
        mode={drawerMode}
        onClose={() => setDrawerMode(null)}
        onSaved={loadIntegrations}
      />
    </AppShell>
  );
}
