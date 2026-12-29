import { useEffect, useMemo, useState } from "react";
import { Check, Copy, Plus } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import { TerminalBlock } from "../components/TerminalBlock";
import { api, type JobRecord } from "../lib/api";
import { formatDateTime, shortHash } from "../lib/format";
import {
  CONSOLE_TABS,
  MCP_CLIENT_CONFIG_SNIPPET,
  type AgentActivityEntry,
  type ApiKeyEntry,
  type ApiRequestLogEntry,
  type ConsoleTabId,
  type DailySeriesPoint,
  type KpiMetric,
  type McpToolPermissionEntry,
  type WebhookEntry,
} from "../data/console.seed";

function buildLiveMetrics(jobs: JobRecord[], kind: "API" | "MCP"): {
  kpis: KpiMetric[];
  series: DailySeriesPoint[];
} {
  const total = jobs.length;
  const certified = jobs.filter((j) => j.state === "CERTIFIED").length;
  const blocked = jobs.filter(
    (j) => j.state === "POLICY_GATED" || j.state === "QUARANTINED"
  ).length;
  const quarantined = jobs.filter((j) => j.state === "QUARANTINED").length;
  const passRate = total > 0 ? Math.round((certified / total) * 100) : 0;

  const kpis: KpiMetric[] = [
    {
      label: kind === "API" ? "API requests" : "MCP tool runs",
      value: String(total),
      sublabel: "Live workspace runs",
    },
    {
      label: "Certified empty",
      value: String(certified),
      sublabel: `${passRate}% pass rate`,
    },
    {
      label: "Blocked / held",
      value: String(blocked),
      sublabel: "409 receipt lock",
    },
    {
      label: "Quarantined",
      value: String(quarantined),
      sublabel: "Residual check",
    },
    {
      label: "PII logged",
      value: "0 B",
      sublabel: "HMAC-SHA256 only",
    },
    {
      label: "Receipt signing",
      value: "Ed25519",
      sublabel: "SHA-256 chain",
    },
  ];

  const today = new Date();
  const buckets = new Map<string, DailySeriesPoint>();
  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const key = d.toISOString().slice(0, 10);
    buckets.set(key, { dayLabel: key.slice(5), successful: 0, unsuccessful: 0 });
  }

  for (const job of jobs) {
    const key = job.createdAt.slice(0, 10);
    const pt = buckets.get(key);
    if (!pt) continue;
    if (job.state === "CERTIFIED") pt.successful += 1;
    else if (job.state === "POLICY_GATED" || job.state === "QUARANTINED") {
      pt.unsuccessful += 1;
    }
  }

  return { kpis, series: [...buckets.values()] };
}

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

const TONE_BADGE_MAP: Record<
  "blue" | "emerald" | "red" | "amber",
  string
> = {
  blue: "bg-[var(--uv-blue-tint)] text-[#1D4ED8]",
  emerald: "bg-[var(--uv-emerald-tint)] text-[#067647]",
  red: "bg-[var(--uv-red-tint)] text-[#B91C1C]",
  amber: "bg-[var(--uv-amber-tint)] text-[#B45309]",
};

function MetricsSection({
  heading,
  kpis,
  chartTitle,
  series,
}: {
  heading: string;
  kpis: KpiMetric[];
  chartTitle: string;
  series: DailySeriesPoint[];
}) {
  const maxTotal = useMemo(
    () =>
      Math.max(
        1,
        ...series.map((point) => point.successful + point.unsuccessful)
      ),
    [series]
  );

  return (
    <section className="divide-y divide-[var(--uv-border)] bg-[var(--uv-card)]">
      <div className="bg-[var(--uv-subtle)] px-5 py-2.5">
        <h3 className="text-[0.75rem] font-semibold uppercase tracking-[0.04em] text-[var(--uv-muted)]">
          {heading}
        </h3>
      </div>

      {/* 6-cell KPI Brick Strip */}
      <div className="grid grid-cols-2 gap-px bg-[var(--uv-border)] sm:grid-cols-3 lg:grid-cols-6">
        {kpis.map((item) => (
          <div key={item.label} className="bg-[var(--uv-card)] px-4 py-3.5">
            <p className="text-[0.75rem] text-[var(--uv-muted)]">{item.label}</p>
            <p className="mt-1.5 text-[1.375rem] font-bold tracking-tight text-[var(--uv-ink)]">
              {item.value}
            </p>
            <p className="mt-1 text-[0.71875rem] text-[var(--uv-muted)]">
              {item.sublabel}
            </p>
          </div>
        ))}
      </div>

      {/* 14-day Stacked Bar Chart Brick */}
      <div className="bg-[var(--uv-card)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h4 className="text-[0.875rem] font-semibold text-[var(--uv-ink)]">
              {chartTitle}
            </h4>
            <p className="mt-0.5 text-[0.75rem] text-[var(--uv-muted)]">
              Last 14 days
            </p>
          </div>
          <div className="flex items-center gap-2">
            <span className="rounded-[5px] bg-[var(--uv-emerald-tint)] px-2.5 py-0.5 text-[0.71875rem] font-medium text-[#067647]">
              Successful
            </span>
            <span className="rounded-[5px] bg-[var(--uv-red-tint)] px-2.5 py-0.5 text-[0.71875rem] font-medium text-[var(--uv-red)]">
              Unsuccessful
            </span>
          </div>
        </div>

        <div
          className="mt-5 flex h-[150px] items-end gap-2"
          role="img"
          aria-label={`${chartTitle} over the last 14 days`}
        >
          {series.map((pt) => {
            const okPct = Math.round((pt.successful / maxTotal) * 100);
            const badPct = Math.round((pt.unsuccessful / maxTotal) * 100);
            return (
              <div
                key={pt.dayLabel}
                title={`${pt.dayLabel}: ${pt.successful} successful, ${pt.unsuccessful} unsuccessful`}
                className="flex h-full flex-1 flex-col justify-end"
              >
                {pt.unsuccessful > 0 && (
                  <div
                    className="w-full rounded-t-[3px] bg-[var(--uv-red)]"
                    style={{ height: `${Math.max(badPct, 3)}%` }}
                  />
                )}
                <div
                  className={[
                    "w-full bg-[#067647]",
                    pt.unsuccessful === 0 ? "rounded-t-[3px]" : "",
                  ].join(" ")}
                  style={{ height: `${Math.max(okPct, 4)}%` }}
                />
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

export function ConsolePage({ counts }: PageProps) {
  const [activeTab, setActiveTab] = useState<ConsoleTabId>("metrics");
  const [showBlockedOnly, setShowBlockedOnly] = useState(false);

  const [apiKeys, setApiKeys] = useState<ApiKeyEntry[]>([]);
  const [newKeyName, setNewKeyName] = useState("");
  const [creatingKey, setCreatingKey] = useState(false);
  const [createdRawKey, setCreatedRawKey] = useState<string | null>(null);
  const [revealedKeysById, setRevealedKeysById] = useState<Record<string, string>>({});
  const [copyingKeyId, setCopyingKeyId] = useState<string | null>(null);
  const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);

  const [webhooks, setWebhooks] = useState<WebhookEntry[]>([]);
  const [addingWebhook, setAddingWebhook] = useState(false);
  const [newWebhookUrl, setNewWebhookUrl] = useState("");
  const [newWebhookEvents, setNewWebhookEvents] = useState("job.needs_action, job.certified");
  const [webhookNotice, setWebhookNotice] = useState<string | null>(null);

  const [mcpTools, setMcpTools] = useState<McpToolPermissionEntry[]>([]);
  const [copiedConfig, setCopiedConfig] = useState(false);
  const [liveJobs, setLiveJobs] = useState<JobRecord[]>([]);

  useEffect(() => {
    let active = true;
    Promise.allSettled([api.listJobs(), api.getDeveloperOverview()]).then(
      ([jobsRes, devRes]) => {
        if (!active) return;
        if (jobsRes.status === "fulfilled") {
          setLiveJobs(jobsRes.value.jobs);
        }
        if (devRes.status === "fulfilled") {
          setApiKeys(devRes.value.apiKeys);
          setWebhooks(devRes.value.webhooks);
          setMcpTools(devRes.value.mcpTools);
        }
      }
    );
    return () => {
      active = false;
    };
  }, []);

  const mergedRequestLogs = useMemo<ApiRequestLogEntry[]>(() => {
    const liveEntries: ApiRequestLogEntry[] = liveJobs
      .filter((job) => job.origin === "API" || job.origin === "MCP")
      .map((job) => {
        const blocked =
          job.state === "POLICY_GATED" || job.state === "QUARANTINED";
        return {
          id: `live-${job.id}`,
          statusCode:
            job.state === "CERTIFIED" ? 200 : blocked ? 409 : 202,
          request: `POST /api/v1/erasure (${job.origin})`,
          subjectHash: shortHash(job.subjectHash, 10, 4),
          result:
            job.state === "CERTIFIED"
              ? "Certified empty · receipt signed"
              : job.state === "POLICY_GATED"
                ? "Blocked · awaiting DPO approval"
                : job.state === "QUARANTINED"
                  ? "Blocked · quarantine residual"
                  : job.state,
          when: formatDateTime(job.createdAt),
          blocked,
        };
      });
    return liveEntries;
  }, [liveJobs]);

  const restMetrics = useMemo(
    () =>
      buildLiveMetrics(
        liveJobs.filter((j) => j.origin === "API"),
        "API"
      ),
    [liveJobs]
  );

  const mcpMetrics = useMemo(
    () =>
      buildLiveMetrics(
        liveJobs.filter((j) => j.origin === "MCP"),
        "MCP"
      ),
    [liveJobs]
  );

  const mergedAgentActivity = useMemo<AgentActivityEntry[]>(() => {
    const liveMcpEntries: AgentActivityEntry[] = liveJobs
      .filter((job) => job.origin === "MCP")
      .map((job) => ({
        id: `live-mcp-${job.id}`,
        agent: "MCP Client",
        tool:
          job.state === "CERTIFIED"
            ? "unvector_verify_receipt"
            : "unvector_request_erasure",
        outcome:
          job.state === "CERTIFIED"
            ? "Receipt verified"
            : job.state === "POLICY_GATED"
              ? "409 · Awaiting DPO"
              : job.state === "QUARANTINED"
                ? "409 · Residual detected"
                : "Running",
        tone:
          job.state === "CERTIFIED"
            ? "emerald"
            : job.state === "QUARANTINED"
              ? "red"
              : job.state === "POLICY_GATED"
                ? "amber"
                : "blue",
        when: formatDateTime(job.createdAt),
      }));
    return liveMcpEntries;
  }, [liveJobs]);

  const visibleRequestLogs = useMemo(
    () =>
      showBlockedOnly
        ? mergedRequestLogs.filter((r) => r.blocked)
        : mergedRequestLogs,
    [mergedRequestLogs, showBlockedOnly]
  );

  const handleCreateKey = async (e: React.FormEvent) => {
    e.preventDefault();
    const label = newKeyName.trim();
    if (!label) return;
    setKeyError(null);
    try {
      const res = await api.createDeveloperApiKey(label);
      setApiKeys((prev) => [res.apiKey, ...prev]);
      setRevealedKeysById((prev) => ({ ...prev, [res.apiKey.id]: res.rawKey }));
      setCreatedRawKey(res.rawKey);
      setNewKeyName("");
      setCreatingKey(false);
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "Failed to create API key");
    }
  };

  const handleCopyApiKey = async (id: string) => {
    setKeyError(null);
    let rawKey = revealedKeysById[id];
    if (!rawKey) {
      setCopyingKeyId(id);
      try {
        const res = await api.revealDeveloperApiKey(id);
        rawKey = res.rawKey;
        setRevealedKeysById((prev) => ({ ...prev, [id]: rawKey }));
      } catch (err) {
        setKeyError(err instanceof Error ? err.message : "Unable to copy API key");
        return;
      } finally {
        setCopyingKeyId(null);
      }
    }
    try {
      await navigator.clipboard.writeText(rawKey);
      setCopiedKeyId(id);
      window.setTimeout(() => {
        setCopiedKeyId((prev) => (prev === id ? null : prev));
      }, 2000);
    } catch {
      setKeyError("Clipboard copy failed. Try again.");
    }
  };

  const handleRevokeKey = async (id: string) => {
    setKeyError(null);
    try {
      await api.revokeDeveloperApiKey(id);
      setApiKeys((prev) => prev.filter((k) => k.id !== id));
      setRevealedKeysById((prev) => {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      });
    } catch (err) {
      setKeyError(err instanceof Error ? err.message : "Failed to revoke API key");
    }
  };

  const handleCreateWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    const endpoint = newWebhookUrl.trim();
    if (!endpoint) return;
    try {
      const res = await api.createDeveloperWebhook(
        endpoint,
        newWebhookEvents.trim() || "job.needs_action, job.certified"
      );
      setWebhooks((prev) => [res.webhook, ...prev]);
      setWebhookNotice(`Registered webhook ${res.webhook.endpoint}`);
      setNewWebhookUrl("");
      setAddingWebhook(false);
    } catch (err) {
      setWebhookNotice(
        err instanceof Error ? err.message : "Failed to register webhook"
      );
    }
  };

  const handleTestWebhook = async (id: string) => {
    setWebhookNotice(null);
    try {
      const res = await api.testDeveloperWebhook(id);
      setWebhookNotice(
        res.delivered
          ? `Test ping delivered (HTTP ${res.statusCode} · ${res.latencyMs}ms)`
          : `Test ping attempted (${res.statusCode ? `HTTP ${res.statusCode}` : "unreachable"} · ${res.latencyMs}ms)`
      );
    } catch {
      setWebhookNotice("Unable to reach API to dispatch test webhook.");
    }
  };

  const handleDeleteWebhook = async (id: string) => {
    setWebhooks((prev) => prev.filter((w) => w.id !== id));
    try {
      await api.deleteDeveloperWebhook(id);
    } catch {
      // Keep optimistic removal in offline mode.
    }
  };

  const handleToggleMcpTool = async (id: string) => {
    const target = mcpTools.find((t) => t.id === id);
    if (!target || target.locked) return;
    const nextEnabled = !target.enabled;
    setMcpTools((prev) =>
      prev.map((t) => (t.id === id ? { ...t, enabled: nextEnabled } : t))
    );
    try {
      await api.toggleDeveloperMcpTool(id, nextEnabled);
    } catch {
      // Keep optimistic toggle in offline mode.
    }
  };

  const handleCopyConfig = async () => {
    await navigator.clipboard.writeText(MCP_CLIENT_CONFIG_SNIPPET);
    setCopiedConfig(true);
    setTimeout(() => setCopiedConfig(false), 1800);
  };

  return (
    <AppShell
      breadcrumb="Developers / Console"
      title="Developer Console"
      counts={counts}
    >
      {/* Flush Brick Console Container */}
      <div className="divide-y divide-[var(--uv-border)] border-b border-[var(--uv-border)] bg-[var(--uv-card)]">
        {/* 5-Tab Underline Sub-Nav */}
        <nav
          aria-label="Developer console sections"
          className="flex flex-wrap gap-6 bg-[var(--uv-card)] px-5 pt-2"
        >
          {CONSOLE_TABS.map((tab) => {
            const isAct = tab.id === activeTab;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                aria-current={isAct ? "page" : undefined}
                className={[
                  "-mb-px border-b-2 pb-2.5 pt-1 text-[0.84375rem] transition-colors",
                  isAct
                    ? "border-[var(--uv-ink)] font-semibold text-[var(--uv-ink)]"
                    : "border-transparent font-medium text-[var(--uv-muted)] hover:text-[var(--uv-ink)]",
                ].join(" ")}
              >
                {tab.label}
              </button>
            );
          })}
        </nav>

        {/* Tab 1: Metrics */}
        {activeTab === "metrics" && (
          <div className="divide-y divide-[var(--uv-border)]">
            <MetricsSection
              heading="REST API"
              kpis={restMetrics.kpis}
              chartTitle="Requests per day"
              series={restMetrics.series}
            />
            <MetricsSection
              heading="MCP agents"
              kpis={mcpMetrics.kpis}
              chartTitle="Tool calls per day"
              series={mcpMetrics.series}
            />
          </div>
        )}

        {/* Tab 2: Logs */}
        {activeTab === "logs" && (
          <div className="divide-y divide-[var(--uv-border)]">
            <section className="overflow-hidden bg-[var(--uv-card)]">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--uv-border)] px-5 py-4">
                <div>
                  <h3 className="text-[0.90625rem] font-semibold text-[var(--uv-ink)]">
                    Recent requests
                  </h3>
                  <p className="text-[0.75rem] text-[var(--uv-muted)]">
                    Latest calls to /api/v1
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowBlockedOnly((v) => !v)}
                  className={[
                    "inline-flex min-h-[34px] items-center rounded-[7px] border px-3 py-1.5 text-[0.75rem] font-medium transition-colors",
                    showBlockedOnly
                      ? "border-[var(--uv-ink)] bg-[var(--uv-ink)] text-white"
                      : "border-[var(--uv-border-strong)] bg-[var(--uv-card)] text-[#374151] hover:bg-[var(--uv-subtle)]",
                  ].join(" ")}
                >
                  Show blocked only
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-center">
                  <thead>
                    <tr className="border-b border-[var(--uv-border)] text-[0.75rem] font-medium text-[var(--uv-muted)]">
                      <th className="px-5 py-2.5">Status</th>
                      <th className="px-4 py-2.5">Request</th>
                      <th className="px-4 py-2.5">Subject</th>
                      <th className="px-4 py-2.5">Result</th>
                      <th className="w-[14%] px-4 py-2.5 text-center">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                    {visibleRequestLogs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={5}
                          className="px-5 py-8 text-center text-[0.8125rem] text-[var(--uv-muted)]"
                        >
                          No API or MCP requests recorded yet.
                        </td>
                      </tr>
                    ) : (
                      visibleRequestLogs.map((row) => {
                      const codeClass =
                        row.statusCode >= 400
                          ? "bg-[var(--uv-amber-tint)] text-[#B45309]"
                          : "bg-[var(--uv-emerald-tint)] text-[#067647]";
                      return (
                        <tr key={row.id} className="hover:bg-[var(--uv-subtle)]/60">
                          <td className="px-5 py-3">
                            <span
                              className={`inline-block rounded-[5px] px-2 py-0.5 font-mono text-[0.71875rem] font-medium ${codeClass}`}
                            >
                              {row.statusCode}
                            </span>
                          </td>
                          <td className="px-4 py-3 font-mono text-[0.78125rem] text-[var(--uv-ink)]">
                            {row.request}
                          </td>
                          <td className="px-4 py-3 font-mono text-[0.78125rem] text-[var(--uv-ink-soft)]">
                            {row.subjectHash}
                          </td>
                          <td className="px-4 py-3 text-[#374151]">{row.result}</td>
                          <td className="px-4 py-3 text-center text-[var(--uv-ink-soft)]">
                            {row.when}
                          </td>
                        </tr>
                      );
                    })
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="overflow-hidden bg-[var(--uv-card)]">
              <div className="border-b border-[var(--uv-border)] px-5 py-4">
                <h3 className="text-[0.90625rem] font-semibold text-[var(--uv-ink)]">
                  Recent agent activity
                </h3>
                <p className="text-[0.75rem] text-[var(--uv-muted)]">
                  Outputs contain subject hashes only
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] border-collapse text-center">
                  <thead>
                    <tr className="border-b border-[var(--uv-border)] text-[0.75rem] font-medium text-[var(--uv-muted)]">
                      <th className="px-5 py-2.5">Agent</th>
                      <th className="px-4 py-2.5">Tool</th>
                      <th className="px-4 py-2.5">Outcome</th>
                      <th className="w-[14%] px-4 py-2.5 text-center">When</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                    {mergedAgentActivity.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="px-5 py-8 text-center text-[0.8125rem] text-[var(--uv-muted)]"
                        >
                          No MCP agent tool calls recorded yet.
                        </td>
                      </tr>
                    ) : (
                      mergedAgentActivity.map((row) => (
                      <tr key={row.id} className="hover:bg-[var(--uv-subtle)]/60">
                        <td className="px-5 py-3 text-[var(--uv-ink)]">{row.agent}</td>
                        <td className="px-4 py-3 font-mono text-[0.78125rem] text-[var(--uv-ink)]">
                          {row.tool}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-[5px] px-2.5 py-0.5 text-[0.71875rem] font-medium ${TONE_BADGE_MAP[row.tone]}`}
                          >
                            {row.outcome}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-center text-[var(--uv-ink-soft)]">
                          {row.when}
                        </td>
                      </tr>
                    ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        )}

        {/* Tab 3: API keys */}
        {activeTab === "api-keys" && (
          <section className="overflow-hidden bg-[var(--uv-card)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--uv-border)] px-5 py-4">
              <div>
                <h3 className="text-[0.90625rem] font-semibold text-[var(--uv-ink)]">
                  API keys
                </h3>
                <p className="text-[0.75rem] text-[var(--uv-muted)]">
                  Bearer tokens for your backend
                </p>
              </div>
              <button
                type="button"
                onClick={() => setCreatingKey((v) => !v)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-1.5 text-[0.78125rem] font-medium text-white hover:bg-[#1E2430]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Create key</span>
              </button>
            </div>

            {keyError && (
              <div className="border-b border-[#FECACA] bg-[var(--uv-red-tint)] px-5 py-2.5 text-[0.78125rem] text-[var(--uv-red)]">
                {keyError}
              </div>
            )}

            {createdRawKey && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-5 py-3 text-[0.78125rem] text-[#067647]">
                <span>
                  New API key created (copy now):{" "}
                  <code className="font-mono font-semibold">{createdRawKey}</code>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard.writeText(createdRawKey);
                    setCreatedRawKey(null);
                  }}
                  className="rounded-[6px] border border-[#A7F3D0] bg-white px-2.5 py-1 text-[0.75rem] font-medium text-[#067647]"
                >
                  Copy &amp; dismiss
                </button>
              </div>
            )}

            {creatingKey && (
              <form
                onSubmit={handleCreateKey}
                className="flex flex-wrap items-center gap-2.5 border-b border-[var(--uv-border)] bg-[var(--uv-subtle)] px-5 py-3"
              >
                <input
                  type="text"
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="Key name (e.g. Staging backend)"
                  aria-label="New API key name"
                  className="h-[36px] flex-1 min-w-[200px] rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-1.5 text-[0.78125rem] font-medium text-white hover:bg-[#1E2430]"
                >
                  Save key
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingKey(false)}
                  className="inline-flex min-h-[36px] items-center rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-1.5 text-[0.78125rem] font-medium text-[var(--uv-ink-soft)]"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[680px] border-collapse text-center">
                <thead>
                  <tr className="border-b border-[var(--uv-border)] text-[0.75rem] font-medium text-[var(--uv-muted)]">
                    <th className="px-5 py-2.5">Name</th>
                    <th className="px-4 py-2.5">Key</th>
                    <th className="px-4 py-2.5">Requests, 30 days</th>
                    <th className="px-4 py-2.5">Last used</th>
                    <th className="w-[20%] px-4 py-2.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                  {apiKeys.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-[0.8125rem] text-[var(--uv-muted)]"
                      >
                        No API keys created yet. Click <strong>Create key</strong> to mint a bearer token for <code>/api/v1/erasure</code>.
                      </td>
                    </tr>
                  ) : (
                    apiKeys.map((k) => {
                      const isCopied = copiedKeyId === k.id;
                      const isCopying = copyingKeyId === k.id;
                      return (
                        <tr key={k.id} className="hover:bg-[var(--uv-subtle)]/60">
                          <td className="px-5 py-3.5 font-semibold text-[var(--uv-ink)]">
                            {k.name}
                          </td>
                          <td className="px-4 py-3.5 text-[0.78125rem] text-[var(--uv-ink)]">
                            <button
                              type="button"
                              onClick={() => void handleCopyApiKey(k.id)}
                              disabled={isCopying}
                              title="Click to copy full API key"
                              className="inline-flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-[0.78125rem] text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] disabled:opacity-60"
                            >
                              <span>{k.maskedKey}</span>
                              {isCopied ? (
                                <Check className="h-3.5 w-3.5 text-[#15803D]" />
                              ) : (
                                <Copy className="h-3.5 w-3.5 text-[var(--uv-muted)]" />
                              )}
                            </button>
                          </td>
                          <td className="px-4 py-3.5 text-[var(--uv-ink)]">
                            {k.requests30d}
                          </td>
                          <td className="px-4 py-3.5 text-[var(--uv-ink)]">
                            {k.lastUsed}
                          </td>
                          <td className="px-4 py-3.5 text-center">
                            <div className="inline-flex items-center justify-center gap-2 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => void handleCopyApiKey(k.id)}
                                disabled={isCopying}
                                className="inline-flex min-h-[32px] items-center gap-1.5 rounded-[6px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] disabled:opacity-60"
                              >
                                {isCopied ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-[#15803D]" />
                                    Copied
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    {isCopying ? "Copying..." : "Copy key"}
                                  </>
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeKey(k.id)}
                                className="inline-flex min-h-[32px] items-center rounded-[6px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-1 text-[0.75rem] font-medium text-[#B91C1C] hover:bg-[var(--uv-red-tint)]"
                              >
                                Revoke
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 4: Webhooks */}
        {activeTab === "webhooks" && (
          <section className="overflow-hidden bg-[var(--uv-card)]">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--uv-border)] px-5 py-4">
              <div>
                <h3 className="text-[0.90625rem] font-semibold text-[var(--uv-ink)]">
                  Webhooks
                </h3>
                <p className="text-[0.75rem] text-[var(--uv-muted)]">
                  Signed POST events sent to your systems
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddingWebhook((v) => !v)}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-1.5 text-[0.78125rem] font-medium text-white hover:bg-[#1E2430]"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>Add endpoint</span>
              </button>
            </div>

            {webhookNotice && (
              <div className="border-b border-[var(--uv-border)] bg-[var(--uv-subtle)] px-5 py-2.5 text-[0.78125rem] text-[var(--uv-ink-soft)]">
                {webhookNotice}
              </div>
            )}

            {addingWebhook && (
              <form
                onSubmit={handleCreateWebhook}
                className="flex flex-wrap items-center gap-2.5 border-b border-[var(--uv-border)] bg-[var(--uv-subtle)] px-5 py-3"
              >
                <input
                  type="url"
                  required
                  value={newWebhookUrl}
                  onChange={(e) => setNewWebhookUrl(e.target.value)}
                  placeholder="https://api.yourapp.com/webhooks/unvector"
                  aria-label="Webhook endpoint URL"
                  className="h-[36px] flex-1 min-w-[240px] rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
                />
                <input
                  type="text"
                  value={newWebhookEvents}
                  onChange={(e) => setNewWebhookEvents(e.target.value)}
                  placeholder="job.needs_action, job.certified"
                  aria-label="Webhook events"
                  className="h-[36px] min-w-[220px] rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
                />
                <button
                  type="submit"
                  className="inline-flex min-h-[36px] items-center rounded-[7px] bg-[var(--uv-brand)] px-3.5 py-1.5 text-[0.78125rem] font-medium text-white hover:bg-[#1E2430]"
                >
                  Save endpoint
                </button>
                <button
                  type="button"
                  onClick={() => setAddingWebhook(false)}
                  className="inline-flex min-h-[36px] items-center rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-1.5 text-[0.78125rem] font-medium text-[var(--uv-ink-soft)]"
                >
                  Cancel
                </button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] border-collapse text-center">
                <thead>
                  <tr className="border-b border-[var(--uv-border)] text-[0.75rem] font-medium text-[var(--uv-muted)]">
                    <th className="px-5 py-2.5">Endpoint</th>
                    <th className="px-4 py-2.5">Events</th>
                    <th className="px-4 py-2.5">Secret</th>
                    <th className="px-4 py-2.5">Delivery</th>
                    <th className="w-[16%] px-4 py-2.5 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                  {webhooks.length === 0 ? (
                    <tr>
                      <td
                        colSpan={5}
                        className="px-5 py-8 text-center text-[0.8125rem] text-[var(--uv-muted)]"
                      >
                        No webhook endpoints configured yet. Click <strong>Add endpoint</strong> to subscribe to job events.
                      </td>
                    </tr>
                  ) : (
                    webhooks.map((wh) => (
                      <tr key={wh.id} className="hover:bg-[var(--uv-subtle)]/60">
                        <td className="px-5 py-3.5 font-mono text-[0.78125rem] text-[var(--uv-ink)]">
                          {wh.endpoint}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="inline-block rounded-[5px] bg-[var(--uv-blue-tint)] px-2.5 py-0.5 text-[0.71875rem] font-medium text-[#1D4ED8]">
                            {wh.events}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[0.78125rem] text-[var(--uv-ink-soft)]">
                          {wh.secret}
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="inline-block rounded-[5px] bg-[var(--uv-emerald-tint)] px-2.5 py-0.5 text-[0.71875rem] font-medium text-[#067647]">
                            {wh.deliveryRate}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => handleTestWebhook(wh.id)}
                              className="inline-flex min-h-[30px] items-center rounded-[6px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)]"
                            >
                              Test
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteWebhook(wh.id)}
                              className="inline-flex min-h-[30px] items-center rounded-[6px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2.5 py-1 text-[0.75rem] font-medium text-[#B91C1C] hover:bg-[var(--uv-red-tint)]"
                            >
                              Remove
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {/* Tab 5: MCP server */}
        {activeTab === "mcp-server" && (
          <div className="divide-y divide-[var(--uv-border)]">
            <div className="bg-[var(--uv-amber-tint)] px-5 py-3 text-[0.78125rem] text-[#92400E]">
              Legal-hold approvals and purges need a person. Agents cannot perform them.
            </div>

            <section className="overflow-hidden bg-[var(--uv-card)]">
              <div className="border-b border-[var(--uv-border)] px-5 py-4">
                <h3 className="text-[0.90625rem] font-semibold text-[var(--uv-ink)]">
                  Agent tools
                </h3>
                <p className="text-[0.75rem] text-[var(--uv-muted)]">
                  Choose what connected agents can call
                </p>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] border-collapse text-center">
                  <thead>
                    <tr className="border-b border-[var(--uv-border)] text-[0.75rem] font-medium text-[var(--uv-muted)]">
                      <th className="px-5 py-2.5">Tool</th>
                      <th className="px-4 py-2.5">Access</th>
                      <th className="px-4 py-2.5">What it does</th>
                      <th className="w-[12%] px-4 py-2.5 text-center">Enabled</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                    {mcpTools.map((tool) => (
                      <tr key={tool.id} className="hover:bg-[var(--uv-subtle)]/60">
                        <td
                          className={[
                            "px-5 py-3 text-[0.78125rem]",
                            tool.isMono
                              ? "font-mono text-[var(--uv-ink)]"
                              : "text-[#374151]",
                          ].join(" ")}
                        >
                          {tool.name}
                        </td>
                        <td className="px-4 py-3">
                          <span
                            className={`inline-block rounded-[5px] px-2.5 py-0.5 text-[0.71875rem] font-medium ${TONE_BADGE_MAP[tool.accessTone]}`}
                          >
                            {tool.accessLabel}
                          </span>
                        </td>
                        <td className="px-4 py-3 text-[#374151]">
                          {tool.description}
                        </td>
                        <td className="px-4 py-3 text-center">
                          {tool.locked ? (
                            <span className="text-[0.78125rem] text-[var(--uv-muted)]">
                              Locked
                            </span>
                          ) : (
                            <button
                              type="button"
                              role="switch"
                              aria-checked={tool.enabled}
                              aria-label={`Toggle ${tool.name}`}
                              onClick={() => handleToggleMcpTool(tool.id)}
                              className="inline-flex min-h-[36px] min-w-[44px] items-center justify-center"
                            >
                              <span
                                className={[
                                  "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full transition-colors",
                                  tool.enabled ? "bg-[#067647]" : "bg-[#D1D5DB]",
                                ].join(" ")}
                              >
                                <span
                                  className={[
                                    "inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform",
                                    tool.enabled
                                      ? "translate-x-4.5"
                                      : "translate-x-1",
                                  ].join(" ")}
                                />
                              </span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="grid grid-cols-1 gap-px bg-[var(--uv-border)] lg:grid-cols-12">
              <div className="flex flex-col justify-between gap-4 bg-[var(--uv-card)] p-5 lg:col-span-5">
                <div>
                  <h3 className="text-[0.90625rem] font-semibold text-[var(--uv-ink)]">
                    Connect a client
                  </h3>
                  <p className="mt-1 text-[0.8125rem] leading-relaxed text-[var(--uv-muted)]">
                    Add this entry to your MCP client settings (Claude Desktop, Cursor, or any
                    stdio-compatible agent runner).
                  </p>
                  <ul className="mt-3 space-y-1 text-[0.75rem] text-[var(--uv-ink-soft)]">
                    <li>1. Paste under <code className="font-mono">mcpServers</code> in your config JSON.</li>
                    <li>2. Set <code className="font-mono">UNVECTOR_API_KEY</code> to your workspace key.</li>
                    <li>3. Agents can scan and request erasures; approvals stay human-gated.</li>
                  </ul>
                </div>

                <div>
                  <button
                    type="button"
                    onClick={handleCopyConfig}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3 py-1.5 text-[0.75rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
                  >
                    {copiedConfig ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--uv-emerald)]" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        <span>Copy config</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              <div className="bg-[var(--uv-subtle)] p-5 lg:col-span-7">
                <TerminalBlock title="mcp-servers.json">
                  {MCP_CLIENT_CONFIG_SNIPPET}
                </TerminalBlock>
              </div>
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}
