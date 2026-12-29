import { useCallback, useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { JobState } from "@unvector/shared";
import { Download, Plus, Search } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import { SelectField } from "../components/SelectField";
import { api, type JobRecord, type JobsListResponse } from "../lib/api";
import {
  CHAOS_PROFILE_OPTIONS,
  IDENTIFIER_LABELS,
  JURISDICTION_LABELS,
  downloadFile,
  formatDateTime,
  getJobStatusMeta,
  getOriginMeta,
  shortHash,
} from "../lib/format";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

type StatusFilter = "ALL" | "NEEDS_ACTION" | JobState;

const PROFILE_LABEL_BY_KEY = new Map(
  CHAOS_PROFILE_OPTIONS.map((o) => [o.value, o.label])
);

export function HistoryPage({ counts }: PageProps) {
  const [data, setData] = useState<JobsListResponse>({
    jobs: [],
    summary: { total: 0, certified: 0, needsApproval: 0, quarantined: 0 },
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ALL");

  const fetchHistory = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listJobs();
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load request history");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchHistory();
  }, [fetchHistory]);

  const kpis = useMemo(() => {
    const total = data.jobs.length;
    const certified = data.jobs.filter((j) => j.state === "CERTIFIED").length;
    const needsAction = data.jobs.filter(
      (j) => j.state === "POLICY_GATED" || j.state === "QUARANTINED"
    ).length;
    const passRate = total > 0 ? Math.round((certified / total) * 100) : 0;
    return { total, certified, needsAction, passRate };
  }, [data.jobs]);

  const filteredJobs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.jobs.filter((job) => {
      if (statusFilter === "NEEDS_ACTION") {
        if (job.state !== "POLICY_GATED" && job.state !== "QUARANTINED") return false;
      } else if (statusFilter !== "ALL" && job.state !== statusFilter) {
        return false;
      }

      if (!q) return true;
      return (
        job.subjectHash.toLowerCase().includes(q) ||
        job.id.toLowerCase().includes(q) ||
        job.jurisdiction.toLowerCase().includes(q) ||
        job.chaosProfile.toLowerCase().includes(q)
      );
    });
  }, [data.jobs, search, statusFilter]);

  const handleExportCsv = () => {
    const header = [
      "job_id",
      "subject_hash",
      "identifier_type",
      "jurisdiction",
      "profile",
      "discovered_count",
      "status",
      "created_at",
    ];
    const rows = filteredJobs.map((j) =>
      [
        j.id,
        j.subjectHash,
        j.identifierType,
        j.jurisdiction,
        j.chaosProfile,
        String(j.discoveredCount),
        j.state,
        j.createdAt,
      ]
        .map((cell) => `"${cell.replaceAll('"', '""')}"`)
        .join(",")
    );
    downloadFile(
      [header.join(","), ...rows].join("\n"),
      `unvector-request-history-${new Date().toISOString().slice(0, 10)}.csv`,
      "text/csv;charset=utf-8"
    );
  };

  const handleExportJson = () => {
    downloadFile(
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          zeroPiiAudit: true,
          count: filteredJobs.length,
          requests: filteredJobs,
        },
        null,
        2
      ),
      `unvector-request-history-${new Date().toISOString().slice(0, 10)}.json`,
      "application/json;charset=utf-8"
    );
  };

  const toggleNeedsActionFilter = () => {
    setStatusFilter((prev) => (prev === "NEEDS_ACTION" ? "ALL" : "NEEDS_ACTION"));
  };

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
      <div className="divide-y divide-[var(--uv-border)] border-b border-[var(--uv-border)] bg-[var(--uv-card)]">
        {/* 4-Card KPI Strip (compact brick grid) */}
        <section className="grid grid-cols-1 gap-px bg-[var(--uv-border)] sm:grid-cols-2 xl:grid-cols-4">
          <div className="bg-[var(--uv-card)] p-4">
            <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
              Total Requests
            </p>
            <p className="mt-1.5 font-mono text-[1.5rem] font-semibold tracking-tight text-[var(--uv-ink)]">
              {kpis.total}
            </p>
            <p className="mt-1 text-[0.75rem] text-[var(--uv-muted)]">
              All orchestrated DSR jobs
            </p>
          </div>

          <div className="bg-[var(--uv-card)] p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
                Verified Empty
              </p>
              <span className="rounded-full border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2 py-0.5 font-mono text-[0.6875rem] font-medium text-[var(--uv-emerald)]">
                {kpis.passRate}% pass rate
              </span>
            </div>
            <p className="mt-1.5 font-mono text-[1.5rem] font-semibold tracking-tight text-[var(--uv-emerald)]">
              {kpis.certified}
            </p>
            <p className="mt-1 text-[0.75rem] text-[var(--uv-muted)]">
              Adversarial checks cleared
            </p>
          </div>

          <button
            type="button"
            onClick={toggleNeedsActionFilter}
            className={[
              "p-4 text-left transition-colors",
              statusFilter === "NEEDS_ACTION"
                ? "bg-[var(--uv-amber-tint)]/55"
                : "bg-[var(--uv-card)] hover:bg-[var(--uv-subtle)]",
            ].join(" ")}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
                Needs Action
              </p>
              <span className="text-[0.6875rem] font-medium text-[var(--uv-amber)]">
                {statusFilter === "NEEDS_ACTION" ? "Filtered" : "Click to filter"}
              </span>
            </div>
            <p className="mt-1.5 font-mono text-[1.5rem] font-semibold tracking-tight text-[var(--uv-amber)]">
              {kpis.needsAction}
            </p>
            <p className="mt-1 text-[0.75rem] text-[var(--uv-muted)]">
              Pending DPO holds + failed checks
            </p>
          </button>

          <div className="bg-[var(--uv-card)] p-4">
            <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
              PII in Audit Logs
            </p>
            <p className="mt-1.5 font-mono text-[1.5rem] font-semibold tracking-tight text-[var(--uv-ink)]">
              0 Bytes
            </p>
            <p className="mt-1 text-[0.75rem] text-[var(--uv-muted)]">
              HMAC-SHA256 correlation only
            </p>
          </div>
        </section>

        {/* All Erasure Requests Table Card */}
        <section className="bg-[var(--uv-card)]">
          {/* Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--uv-border)] px-5 py-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
                All Erasure Requests
              </h2>
              <span className="rounded-full border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2 py-0.5 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                {filteredJobs.length}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--uv-muted)]" />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search subject_hash or job ID..."
                  aria-label="Search subject_hash or job ID"
                  className="h-[38px] w-full min-w-[230px] rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] pl-8 pr-3 font-mono text-[0.8125rem] text-[var(--uv-ink)] sm:w-[260px]"
                />
              </div>

              <div className="w-[158px]">
                <SelectField
                  id="history-status-filter"
                  ariaLabel="Filter by request status"
                  value={statusFilter}
                  onChange={setStatusFilter}
                  options={[
                    { value: "ALL", label: "All Statuses" },
                    { value: "NEEDS_ACTION", label: "Needs Action" },
                    { value: "CERTIFIED", label: "Verified Empty" },
                    { value: "POLICY_GATED", label: "Needs Approval" },
                    { value: "QUARANTINED", label: "Failed Check" },
                  ]}
                />
              </div>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={filteredJobs.length === 0}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Export CSV</span>
              </button>

              <button
                type="button"
                onClick={handleExportJson}
                disabled={filteredJobs.length === 0}
                className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)] disabled:opacity-50"
              >
                <span>JSON</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="m-5 rounded-[7px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
              {error}
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] border-collapse text-center">
              <thead>
                <tr className="border-b border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[0.6875rem] font-semibold uppercase tracking-[0.05em] text-[var(--uv-muted)]">
                  <th className="px-5 py-3">Subject Key</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Sources</th>
                  <th className="px-4 py-3">Outcome</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Date</th>
                  <th className="w-[230px] whitespace-nowrap px-4 py-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                {loading ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-8 text-center text-[var(--uv-muted)]">
                      Loading erasure request ledger...
                    </td>
                  </tr>
                ) : filteredJobs.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-10 text-center text-[var(--uv-muted)]">
                      No erasure requests match this filter.{" "}
                      <Link to="/" className="font-medium text-[var(--uv-ink)] underline">
                        Start a new request
                      </Link>
                      .
                    </td>
                  </tr>
                ) : (
                  filteredJobs.map((job: JobRecord) => {
                    const statusMeta = getJobStatusMeta(job.state);
                    const outcomeLabel =
                      job.state === "INGESTED" && job.discoveredCount === 0
                        ? "Incomplete"
                        : job.state === "QUARANTINED"
                          ? "Quarantined"
                          : PROFILE_LABEL_BY_KEY.get(job.chaosProfile) ?? job.chaosProfile;
                    const primaryActionLabel =
                      job.state === "QUARANTINED"
                        ? "Retry"
                        : job.state === "POLICY_GATED"
                          ? "Review"
                          : "Inspect";

                    return (
                      <tr
                        key={job.id}
                        className="transition-colors hover:bg-[var(--uv-subtle)]/65"
                      >
                        <td className="px-5 py-3.5 text-center">
                          <div className="flex items-center justify-center gap-2">
                            <span className="font-mono text-[0.75rem] font-medium text-[var(--uv-ink)]">
                              {shortHash(job.subjectHash, 12, 6)}
                            </span>
                            <span
                              className={`rounded-[4px] border px-1.5 py-0.5 font-mono text-[0.625rem] font-medium ${getOriginMeta(job.origin).pillClass}`}
                            >
                              {getOriginMeta(job.origin).label}
                            </span>
                          </div>
                          <div className="mt-0.5 font-mono text-[0.6875rem] text-[var(--uv-muted)]">
                            {JURISDICTION_LABELS[job.jurisdiction]}
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <span className="rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2 py-0.5 font-mono text-[0.75rem] text-[var(--uv-ink-soft)]">
                            {IDENTIFIER_LABELS[job.identifierType]}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[0.8125rem] text-[var(--uv-ink)]">
                          {job.discoveredCount} records
                        </td>
                        <td className="px-4 py-3.5 text-[var(--uv-ink-soft)]">
                          {outcomeLabel}
                        </td>
                        <td className="px-4 py-3.5">
                          <span
                            className={[
                              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[0.75rem] font-medium",
                              statusMeta.pillClass,
                            ].join(" ")}
                          >
                            <span
                              className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`}
                            />
                            {statusMeta.label}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                          {formatDateTime(job.createdAt)}
                        </td>
                        <td className="px-4 py-3.5 text-center">
                          <div className="inline-flex items-center justify-center gap-2 whitespace-nowrap">
                            <Link
                              to={`/requests/${job.id}`}
                              className="inline-flex min-h-[34px] shrink-0 items-center whitespace-nowrap rounded-[6px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
                            >
                              {primaryActionLabel}
                            </Link>

                            {job.state === "CERTIFIED" && (
                              <button
                                type="button"
                                onClick={() => void api.downloadCertificatePdf(job.id)}
                                className="inline-flex min-h-[34px] shrink-0 items-center gap-1 whitespace-nowrap rounded-[6px] bg-[var(--uv-brand)] px-2.5 py-1 text-[0.75rem] font-medium text-white hover:bg-[#1E2430]"
                              >
                                <Download className="h-3 w-3 shrink-0" />
                                <span>Download PDF</span>
                              </button>
                            )}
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
      </div>
    </AppShell>
  );
}
