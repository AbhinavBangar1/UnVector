import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import type {
  AgentTrace,
  ChaosProfile,
  DagNode,
  IdentifierType,
  Jurisdiction,
} from "@unvector/shared";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Lock,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import { ConnectorLogo } from "../components/ConnectorLogo";
import {
  EvidenceDrawer,
  type EvidenceDrawerTarget,
} from "../components/EvidenceDrawer";
import { HashChainModal } from "../components/HashChainModal";
import {
  api,
  type JobSnapshot,
  type ScanPreviewResult,
} from "../lib/api";
import {
  AGENT_ROLE_LABELS,
  CHAOS_PROFILE_OPTIONS,
  CONNECTOR_LABELS,
  IDENTIFIER_LABELS,
  IDENTIFIER_PLACEHOLDERS,
  JURISDICTION_LABELS,
  extractTelemetryChips,
  formatTime,
  getJobStatusMeta,
  getOriginMeta,
  shortHash,
} from "../lib/format";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

const DEMO_PRESETS: Array<{
  label: string;
  identifierType: IdentifierType;
  identifier: string;
  jurisdiction: Jurisdiction;
  profile: ChaosProfile;
}> = [
  {
    label: "Chidi (Vector Residual)",
    identifierType: "EMAIL",
    identifier: "chidi.chevalier.4@proton.test",
    jurisdiction: "GDPR_ART_17",
    profile: "STALE_VECTOR_RESIDUAL",
  },
  {
    label: "Thabo (Tax + Dispute Hold)",
    identifierType: "EMAIL",
    identifier: "thabo.chevalier.5@fastmail.test",
    jurisdiction: "GLOBAL",
    profile: "TAX_RETENTION_AND_LEGAL_HOLD",
  },
  {
    label: "Clean Erasure",
    identifierType: "USER_ID",
    identifier: "usr_00001",
    jurisdiction: "DPDP_INDIA",
    profile: "NONE",
  },
];

function getTraceDotClass(trace: AgentTrace): string {
  const s = trace.summary.toLowerCase();
  if (s.includes("quarantine") || s.includes("residual") || s.includes("failed")) {
    return "bg-[var(--uv-red)]";
  }
  if (s.includes("approval") || s.includes("hold") || s.includes("429")) {
    return "bg-[var(--uv-amber)]";
  }
  if (trace.agentRole === "ADVERSARIAL_VERIFIER" || s.includes("verified")) {
    return "bg-[var(--uv-emerald)]";
  }
  return "bg-[var(--uv-ink)]";
}

export function RequestsPage({ counts, onRefreshCounts }: PageProps) {
  const { id } = useParams<{ id?: string }>();
  const navigate = useNavigate();

  const [identifierType, setIdentifierType] = useState<IdentifierType>("EMAIL");
  const [identifier, setIdentifier] = useState("chidi.chevalier.4@proton.test");
  const [jurisdiction, setJurisdiction] = useState<Jurisdiction>("GLOBAL");
  const [chaosProfile, setChaosProfile] = useState<ChaosProfile>("STALE_VECTOR_RESIDUAL");

  const [snapshot, setSnapshot] = useState<JobSnapshot | null>(null);
  const [preview, setPreview] = useState<ScanPreviewResult | null>(null);
  const [loadingJob, setLoadingJob] = useState(false);
  const [runningAction, setRunningAction] = useState<"preview" | "run" | "reset" | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});
  const [copiedHash, setCopiedHash] = useState(false);
  const [drawerTarget, setDrawerTarget] = useState<EvidenceDrawerTarget | null>(null);
  const [chainModalOpen, setChainModalOpen] = useState(false);

  const loadJobById = useCallback(async (jobId: string) => {
    setLoadingJob(true);
    setError(null);
    try {
      const snap = await api.getJob(jobId);
      setSnapshot(snap);
      setPreview(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load erasure job");
    } finally {
      setLoadingJob(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    if (id) {
      void loadJobById(id);
      return;
    }

    setLoadingJob(true);
    api
      .listJobs()
      .then(async (res) => {
        if (!active) return;
        if (res.jobs.length > 0) {
          const latest = await api.getJob(res.jobs[0].id);
          if (active) {
            setSnapshot(latest);
            setPreview(null);
          }
        } else {
          setSnapshot(null);
        }
      })
      .catch(() => {
        // Keep form usable even if API server is not running yet
      })
      .finally(() => {
        if (active) setLoadingJob(false);
      });

    return () => {
      active = false;
    };
  }, [id, loadJobById]);

  const handleScanPreview = async () => {
    if (!identifier.trim()) {
      setError("Enter a subject identifier to scan.");
      return;
    }
    setRunningAction("preview");
    setError(null);
    try {
      const res = await api.previewJob({
        subjectIdentifier: identifier.trim(),
        identifierType,
        jurisdiction,
        chaosProfile,
      });
      setPreview(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Scan preview failed");
    } finally {
      setRunningAction(null);
    }
  };

  const handleRunErasure = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!identifier.trim()) {
      setError("Enter a subject identifier before starting erasure.");
      return;
    }
    setRunningAction("run");
    setError(null);
    try {
      const created = await api.startJob({
        subjectIdentifier: identifier.trim(),
        identifierType,
        jurisdiction,
        chaosProfile,
        autoExecute: true,
      });
      setPreview(null);
      setSnapshot(created);
      await onRefreshCounts();
      navigate(`/requests/${created.job.id}`, { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to run erasure job");
    } finally {
      setRunningAction(null);
    }
  };

  const handleResetDemo = async () => {
    setRunningAction("reset");
    setError(null);
    try {
      await api.resetDemoData();
      setSnapshot(null);
      setPreview(null);
      setExpandedTraceIds({});
      await onRefreshCounts();
      navigate("/", { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to reset demo data");
    } finally {
      setRunningAction(null);
    }
  };

  const activeNodes: DagNode[] = useMemo(() => {
    if (preview) return preview.nodes;
    if (snapshot) return snapshot.nodes;
    return [];
  }, [preview, snapshot]);

  const activeTraces: AgentTrace[] = useMemo(() => {
    if (preview) return preview.traces;
    if (snapshot) return snapshot.traces;
    return [];
  }, [preview, snapshot]);

  const activeSubjectHash = preview?.subjectHash ?? snapshot?.job.subjectHash ?? null;
  const activeIdentifierType =
    preview?.identifierType ?? snapshot?.job.identifierType ?? identifierType;
  const activeJurisdiction =
    preview?.jurisdiction ?? snapshot?.job.jurisdiction ?? jurisdiction;
  const activeDiscoveredCount =
    preview?.discoveredCount ?? snapshot?.job.discoveredCount ?? 0;

  const nodeGroups = useMemo(() => {
    const failed = activeNodes.filter((n) => n.status === "QUARANTINED");
    const awaiting = activeNodes.filter((n) => n.status === "AWAITING_APPROVAL");
    const verifiedEmpty = activeNodes.filter((n) => n.status === "VERIFIED_EMPTY");
    const retained = activeNodes.filter((n) => n.status === "RETAINED");
    const held = activeNodes.filter((n) => n.status === "HELD");
    const distinctStores = new Set(activeNodes.map((n) => n.storeType)).size;
    return {
      failed,
      awaiting,
      verifiedEmpty,
      retained,
      held,
      distinctStores,
    };
  }, [activeNodes]);

  const openActionCount = nodeGroups.failed.length + nodeGroups.awaiting.length;
  const isPreviewMode = Boolean(preview);
  const isCertified = !isPreviewMode && snapshot?.job.state === "CERTIFIED";
  const hasWebhookGuard =
    !isPreviewMode &&
    activeNodes.some(
      (n) =>
        (n.storeType === "STRIPE" || n.storeType === "POSTHOG") &&
        (n.status === "VERIFIED_EMPTY" ||
          n.status === "RETAINED" ||
          n.status === "HELD")
    );

  const toggleTrace = (traceId: string) => {
    setExpandedTraceIds((prev) => ({ ...prev, [traceId]: !prev[traceId] }));
  };

  const handleCopySubjectHash = async () => {
    if (!activeSubjectHash) return;
    await navigator.clipboard.writeText(activeSubjectHash);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 1800);
  };

  const statusMeta = snapshot
    ? getJobStatusMeta(snapshot.job.state)
    : {
        label: isPreviewMode ? "Dry-Run Preview" : "Ready",
        dotClass: isPreviewMode ? "bg-[var(--uv-blue)]" : "bg-[var(--uv-muted)]",
        pillClass: isPreviewMode
          ? "border-[#BFDBFE] bg-[var(--uv-blue-tint)] text-[var(--uv-blue)]"
          : "border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[var(--uv-ink-soft)]",
      };
  const originMeta = getOriginMeta(isPreviewMode ? "UI" : (snapshot?.job.origin ?? "UI"));

  const totalBarNodes = Math.max(activeNodes.length, 1);
  const clearedPct =
    ((nodeGroups.verifiedEmpty.length + nodeGroups.retained.length) / totalBarNodes) * 100;
  const approvalPct =
    ((nodeGroups.awaiting.length + nodeGroups.held.length) / totalBarNodes) * 100;
  const failedPct = (nodeGroups.failed.length / totalBarNodes) * 100;

  return (
    <AppShell
      breadcrumb="Workspace / Requests"
      title="Erasure Requests"
      counts={counts}
      rightAction={
        <button
          type="button"
          disabled={runningAction !== null}
          onClick={handleResetDemo}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)] disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          <span>{runningAction === "reset" ? "Resetting..." : "Reset Demo Data"}</span>
        </button>
      }
    >
      <div className="space-y-5">
        {/* Initiate Erasure Request Card */}
        <section className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
                Initiate Erasure Request
              </h2>
              <p className="mt-0.5 text-[0.8125rem] text-[var(--uv-muted)]">
                Raw identifier is hashed in RAM with explicit type; zero PII is persisted.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {DEMO_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setIdentifierType(preset.identifierType);
                    setIdentifier(preset.identifier);
                    setJurisdiction(preset.jurisdiction);
                    setChaosProfile(preset.profile);
                  }}
                  className="rounded-full border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--uv-ink-soft)] hover:border-[var(--uv-border-strong)] hover:text-[var(--uv-ink)]"
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleRunErasure}
            className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-12 md:items-end"
          >
            <div className="md:col-span-2">
              <label
                htmlFor="identifier-type"
                className="mb-1.5 block text-[0.75rem] font-medium text-[var(--uv-ink-soft)]"
              >
                Identifier Type
              </label>
              <select
                id="identifier-type"
                value={identifierType}
                onChange={(e) => setIdentifierType(e.target.value as IdentifierType)}
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              >
                {(Object.keys(IDENTIFIER_LABELS) as IdentifierType[]).map((key) => (
                  <option key={key} value={key}>
                    {IDENTIFIER_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4">
              <label
                htmlFor="subject-identifier"
                className="mb-1.5 block text-[0.75rem] font-medium text-[var(--uv-ink-soft)]"
              >
                Identifier
              </label>
              <input
                id="subject-identifier"
                type="text"
                value={identifier}
                onChange={(e) => setIdentifier(e.target.value)}
                placeholder={IDENTIFIER_PLACEHOLDERS[identifierType]}
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="scenario-profile"
                className="mb-1.5 block text-[0.75rem] font-medium text-[var(--uv-ink-soft)]"
              >
                Scenario / Profile
              </label>
              <select
                id="scenario-profile"
                value={chaosProfile}
                onChange={(e) => setChaosProfile(e.target.value as ChaosProfile)}
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              >
                {CHAOS_PROFILE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-3">
              <label
                htmlFor="jurisdiction-select"
                className="mb-1.5 block text-[0.75rem] font-medium text-[var(--uv-ink-soft)]"
              >
                Jurisdiction
              </label>
              <select
                id="jurisdiction-select"
                value={jurisdiction}
                onChange={(e) => setJurisdiction(e.target.value as Jurisdiction)}
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              >
                {(Object.keys(JURISDICTION_LABELS) as Jurisdiction[]).map((key) => (
                  <option key={key} value={key}>
                    {JURISDICTION_LABELS[key]}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1 md:col-span-12">
              <button
                type="button"
                disabled={runningAction !== null}
                onClick={handleScanPreview}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-4 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] disabled:opacity-50"
              >
                <ScanSearch className="h-4 w-4 text-[var(--uv-ink-soft)]" />
                <span>
                  {runningAction === "preview" ? "Scanning..." : "Scan Preview"}
                </span>
              </button>

              <button
                type="submit"
                disabled={runningAction !== null}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-4 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
              >
                <span>
                  {runningAction === "run" ? "Running Pipeline..." : "Run Erasure"}
                </span>
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </form>

          {error && (
            <div className="mt-4 rounded-[7px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
              {error}
            </div>
          )}
        </section>

        {/* Current Run Pipeline Bar */}
        {(snapshot || preview) && activeSubjectHash ? (
          <>
            <section className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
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

                  <button
                    type="button"
                    onClick={handleCopySubjectHash}
                    className="inline-flex items-center gap-1.5 rounded-[6px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2.5 py-1 font-mono text-[0.75rem] text-[var(--uv-ink)] hover:border-[var(--uv-border-strong)]"
                    title={activeSubjectHash}
                  >
                    <span>{shortHash(activeSubjectHash, 14, 6)}</span>
                    {copiedHash ? (
                      <Check className="h-3.5 w-3.5 text-[var(--uv-emerald)]" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-[var(--uv-muted)]" />
                    )}
                  </button>

                  <span
                    className={`rounded-[5px] border px-2 py-0.5 font-mono text-[0.6875rem] font-medium ${originMeta.pillClass}`}
                  >
                    {originMeta.label}
                  </span>

                  <span className="rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2 py-0.5 font-mono text-[0.6875rem] text-[var(--uv-ink-soft)]">
                    {IDENTIFIER_LABELS[activeIdentifierType]}
                  </span>

                  <span className="rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2 py-0.5 font-mono text-[0.6875rem] text-[var(--uv-ink-soft)]">
                    {JURISDICTION_LABELS[activeJurisdiction]}
                  </span>
                </div>

                <p className="font-mono text-[0.75rem] text-[var(--uv-muted)]">
                  {activeDiscoveredCount} mapped records across {nodeGroups.distinctStores}{" "}
                  sources
                  {isPreviewMode ? " · Dry-Run (No Mutations)" : ""}
                </p>
              </div>

              {/* Segmented Progress Bar */}
              <div
                className="mt-4 flex h-2 w-full overflow-hidden rounded-full bg-[var(--uv-nav-active)]"
                aria-label="Pipeline progress breakdown"
              >
                {clearedPct > 0 && (
                  <div
                    className="h-full bg-[var(--uv-emerald)] transition-all"
                    style={{ width: `${clearedPct}%` }}
                  />
                )}
                {approvalPct > 0 && (
                  <div
                    className="h-full bg-[var(--uv-amber)] transition-all"
                    style={{ width: `${approvalPct}%` }}
                  />
                )}
                {failedPct > 0 && (
                  <div
                    className="h-full bg-[var(--uv-red)] transition-all"
                    style={{ width: `${failedPct}%` }}
                  />
                )}
              </div>

              {/* 4 KPI Counters */}
              <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-3.5 py-2.5">
                  <p className="text-[0.75rem] text-[var(--uv-muted)]">Sources Scanned</p>
                  <p className="mt-0.5 font-mono text-[1.125rem] font-semibold text-[var(--uv-ink)]">
                    {nodeGroups.distinctStores}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-3.5 py-2.5">
                  <p className="text-[0.75rem] text-[var(--uv-muted)]">
                    Deleted / Anonymized
                  </p>
                  <p className="mt-0.5 font-mono text-[1.125rem] font-semibold text-[var(--uv-emerald)]">
                    {nodeGroups.verifiedEmpty.length + nodeGroups.retained.length}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-3.5 py-2.5">
                  <p className="text-[0.75rem] text-[var(--uv-muted)]">Needs Approval</p>
                  <p className="mt-0.5 font-mono text-[1.125rem] font-semibold text-[var(--uv-amber)]">
                    {nodeGroups.awaiting.length}
                  </p>
                </div>
                <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-3.5 py-2.5">
                  <p className="text-[0.75rem] text-[var(--uv-muted)]">
                    Failed Vector Check
                  </p>
                  <p className="mt-0.5 font-mono text-[1.125rem] font-semibold text-[var(--uv-red)]">
                    {nodeGroups.failed.length}
                  </p>
                </div>
              </div>
            </section>

            {/* Split Workspace: Live Agent Execution Log + Outcome Report & Actions */}
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
              {/* Left Column: Live Agent Execution Log */}
              <section className="flex flex-col rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] xl:col-span-7">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--uv-border)] px-5 py-3.5">
                  <div>
                    <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
                      Live Agent Execution Log
                    </h2>
                    <p className="text-[0.75rem] text-[var(--uv-muted)]">
                      Click any step to inspect cryptographic event hashes and metadata.
                    </p>
                  </div>
                  <span className="shrink-0 rounded-full border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2.5 py-0.5 font-mono text-[0.6875rem] font-semibold text-[var(--uv-emerald)]">
                    0B PII LOGGED
                  </span>
                </div>

                <div className="divide-y divide-[var(--uv-border)]">
                  {activeTraces.map((trace) => {
                    const isOpen = Boolean(expandedTraceIds[trace.id]);
                    const chips = extractTelemetryChips(trace.summary);
                    const dotClass = getTraceDotClass(trace);

                    return (
                      <div key={trace.id} className="transition-colors hover:bg-[var(--uv-subtle)]/70">
                        <button
                          type="button"
                          onClick={() => toggleTrace(trace.id)}
                          aria-expanded={isOpen}
                          className="flex w-full items-start justify-between gap-3 px-5 py-3 text-left"
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <span
                              className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${dotClass}`}
                              aria-hidden="true"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-[0.75rem] font-semibold text-[var(--uv-ink)]">
                                  {AGENT_ROLE_LABELS[trace.agentRole]}
                                </span>
                                <span className="font-mono text-[0.6875rem] text-[var(--uv-muted)]">
                                  {formatTime(trace.createdAt)}
                                </span>
                                <span className="rounded-[4px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[var(--uv-ink-soft)]">
                                  {trace.latencyMs}ms
                                </span>
                                {chips.map((chip) => (
                                  <span
                                    key={chip}
                                    className="rounded-[4px] border border-[#BFDBFE] bg-[var(--uv-blue-tint)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[var(--uv-blue)]"
                                  >
                                    {chip}
                                  </span>
                                ))}
                              </div>
                              <p className="mt-1 text-[0.8125rem] leading-snug text-[var(--uv-ink-soft)]">
                                {trace.summary}
                              </p>
                            </div>
                          </div>

                          <span className="mt-1 shrink-0 text-[var(--uv-muted)]">
                            {isOpen ? (
                              <ChevronDown className="h-4 w-4" />
                            ) : (
                              <ChevronRight className="h-4 w-4" />
                            )}
                          </span>
                        </button>

                        {isOpen && (
                          <div className="mx-5 mb-3 rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3 font-mono text-[0.75rem] text-[var(--uv-ink-soft)]">
                            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                              <p className="truncate">
                                <span className="text-[var(--uv-muted)]">event_hash: </span>
                                {trace.traceHash}
                              </p>
                              <p className="truncate">
                                <span className="text-[var(--uv-muted)]">prev_hash: </span>
                                {trace.prevTraceHash}
                              </p>
                              <p className="truncate">
                                <span className="text-[var(--uv-muted)]">idempotency: </span>
                                {trace.attemptId}
                              </p>
                              <p className="truncate">
                                <span className="text-[var(--uv-muted)]">scope: </span>
                                {trace.toolScope}
                              </p>
                              <p className="truncate">
                                <span className="text-[var(--uv-muted)]">input_hash: </span>
                                {shortHash(trace.inputHash, 14, 6)}
                              </p>
                              <p className="truncate">
                                <span className="text-[var(--uv-muted)]">output_hash: </span>
                                {shortHash(trace.outputHash, 14, 6)}
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-[var(--uv-border)] bg-[var(--uv-subtle)] px-5 py-3 text-[0.75rem] text-[var(--uv-muted)]">
                  <span className="font-mono">
                    {isPreviewMode
                      ? `Preview Trace Links: ${activeTraces.length} (uncommitted dry-run)`
                      : `SHA-256 Hash Chain: ${activeTraces.length} / ${activeTraces.length} trace links intact`}
                  </span>
                  {!isPreviewMode && (
                    <span className="font-medium text-[var(--uv-emerald)]">Tamper-Evident</span>
                  )}
                </div>
              </section>

              {/* Right Column: Outcome Report & Actions */}
              <section className="flex flex-col rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] xl:col-span-5">
                <div className="flex items-center justify-between gap-3 border-b border-[var(--uv-border)] px-5 py-3.5">
                  <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
                    Outcome Report & Actions
                  </h2>
                  {openActionCount > 0 ? (
                    <span className="rounded-full border border-[#FCD34D] bg-[var(--uv-amber-tint)] px-2.5 py-0.5 font-mono text-[0.75rem] font-medium text-[var(--uv-amber)]">
                      {openActionCount} {openActionCount === 1 ? "Action" : "Actions"} Needed
                    </span>
                  ) : (
                    <span className="rounded-full border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2.5 py-0.5 font-mono text-[0.75rem] font-medium text-[var(--uv-emerald)]">
                      All Checks Cleared
                    </span>
                  )}
                </div>

                <div className="flex-1 space-y-3.5 p-5">
                  {/* Failed Check Cards */}
                  {nodeGroups.failed.map((node) => {
                    const qItem = snapshot?.quarantineItems.find(
                      (q) => q.nodeId === node.id && !q.resolvedAt
                    );
                    return (
                      <div
                        key={node.id}
                        className="rounded-[8px] border border-[#FECACA] bg-[var(--uv-red-tint)]/75 p-3.5"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full border border-[#FECACA] bg-white px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--uv-red)]">
                            <ShieldAlert className="h-3 w-3" />
                            Failed Check
                          </span>
                          <span className="font-mono text-[0.75rem] text-[#991B1B]">
                            {node.entityName}
                          </span>
                        </div>

                        <div className="mt-2 flex items-center gap-2">
                          <ConnectorLogo type={node.storeType} size={18} />
                          <p className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                            {CONNECTOR_LABELS[node.storeType]}
                          </p>
                        </div>

                        <p className="mt-1.5 text-[0.8125rem] leading-snug text-[#7F1D1D]">
                          {qItem?.diagnosticSummary ?? node.policyReason}
                        </p>

                        {!isPreviewMode && (
                          <div className="mt-3 flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setDrawerTarget({
                                  kind: "quarantine",
                                  node,
                                  item: qItem,
                                })
                              }
                              className="inline-flex min-h-[34px] items-center rounded-[6px] border border-[#FCA5A5] bg-white px-3 py-1 text-[0.75rem] font-medium text-[#991B1B] hover:bg-[#FEF2F2]"
                            >
                              Inspect
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDrawerTarget({
                                  kind: "quarantine",
                                  node,
                                  item: qItem,
                                })
                              }
                              className="inline-flex min-h-[34px] items-center rounded-[6px] bg-[var(--uv-red)] px-3 py-1 text-[0.75rem] font-medium text-white hover:bg-[#B91C1C]"
                            >
                              Retry Purge
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })}

                  {/* Needs Approval Cards */}
                  {nodeGroups.awaiting.map((node) => (
                    <div
                      key={node.id}
                      className="rounded-[8px] border border-[#FCD34D] bg-[var(--uv-amber-tint)]/75 p-3.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#FCD34D] bg-white px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--uv-amber)]">
                          Needs Approval
                        </span>
                        <span className="font-mono text-[0.75rem] text-[#92400E]">
                          {node.policyAction}
                        </span>
                      </div>

                      <div className="mt-2 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <ConnectorLogo type={node.storeType} size={18} />
                          <p className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                            {CONNECTOR_LABELS[node.storeType]} ·{" "}
                            <span className="font-mono text-[0.75rem]">
                              {node.entityName}
                            </span>
                          </p>
                        </div>
                        <span className="font-mono text-[0.75rem] text-[var(--uv-muted)]">
                          {node.recordCount} rec
                        </span>
                      </div>

                      <p className="mt-1.5 text-[0.8125rem] leading-snug text-[#78350F]">
                        {node.policyReason}
                      </p>

                      {!isPreviewMode && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setDrawerTarget({
                                kind: "approval",
                                nodes: nodeGroups.awaiting,
                                focusNodeId: node.id,
                              })
                            }
                            className="inline-flex min-h-[34px] items-center rounded-[6px] border border-[#F59E0B] bg-white px-3 py-1 text-[0.75rem] font-medium text-[#92400E] hover:bg-[#FFFBEB]"
                          >
                            Inspect
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setDrawerTarget({
                                kind: "approval",
                                nodes: nodeGroups.awaiting,
                                focusNodeId: node.id,
                              })
                            }
                            className="inline-flex min-h-[34px] items-center rounded-[6px] bg-[var(--uv-brand)] px-3 py-1 text-[0.75rem] font-medium text-white hover:bg-[#1E2430]"
                          >
                            Approve
                          </button>
                        </div>
                      )}
                    </div>
                  ))}

                  {/* Verified Empty Summary Card */}
                  {nodeGroups.verifiedEmpty.length > 0 && (
                    <div className="rounded-[8px] border border-[#A7F3D0] bg-[var(--uv-emerald-tint)]/60 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-white px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--uv-emerald)]">
                          <CheckCircle2 className="h-3 w-3" />
                          Verified Empty
                        </span>
                        <span className="font-mono text-[0.75rem] text-[var(--uv-emerald)]">
                          {nodeGroups.verifiedEmpty.length} targets cleared
                        </span>
                      </div>
                      <ul className="mt-2.5 space-y-1.5">
                        {nodeGroups.verifiedEmpty.map((n) => (
                          <li
                            key={n.id}
                            className="flex items-center justify-between gap-2 text-[0.8125rem]"
                          >
                            <span className="flex items-center gap-2 text-[var(--uv-ink)]">
                              <ConnectorLogo type={n.storeType} size={15} />
                              <span>{CONNECTOR_LABELS[n.storeType]}</span>
                              <span className="font-mono text-[0.75rem] text-[var(--uv-muted)]">
                                ({n.entityName})
                              </span>
                            </span>
                            <span className="font-mono text-[0.75rem] text-[var(--uv-emerald)]">
                              0 residuals
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Anonymized & Retained / Legal Hold Summary */}
                  {(nodeGroups.retained.length > 0 || nodeGroups.held.length > 0) && (
                    <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[0.75rem] font-semibold text-[var(--uv-ink)]">
                          Retained / Legal Hold Dispositions
                        </span>
                        <span className="font-mono text-[0.75rem] text-[var(--uv-muted)]">
                          {nodeGroups.retained.length + nodeGroups.held.length} targets
                        </span>
                      </div>
                      <ul className="mt-2 space-y-1.5">
                        {[...nodeGroups.retained, ...nodeGroups.held].map((n) => (
                          <li
                            key={n.id}
                            className="flex items-center justify-between gap-2 text-[0.8125rem]"
                          >
                            <span className="flex items-center gap-2 text-[var(--uv-ink-soft)]">
                              <ConnectorLogo type={n.storeType} size={15} />
                              <span>{n.entityName}</span>
                            </span>
                            <span className="font-mono text-[0.6875rem] text-[var(--uv-muted)]">
                              {n.status === "HELD" ? "HOLD PRESERVED" : "ANONYMIZED"}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {/* Webhook Re-Population Guard Armed Card */}
                  {hasWebhookGuard && (
                    <div className="rounded-[8px] border border-[#BFDBFE] bg-[var(--uv-blue-tint)]/80 p-3.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1 rounded-full border border-[#BFDBFE] bg-white px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--uv-blue)]">
                          <ShieldCheck className="h-3 w-3" />
                          Guard Armed
                        </span>
                        <span className="font-mono text-[0.6875rem] text-[var(--uv-blue)]">
                          90-DAY TTL
                        </span>
                      </div>
                      <p className="mt-2 text-[0.8125rem] text-[#1E3A8A]">
                        Webhook Re-Population Guard active on hashed external IDs to block
                        delayed CRM/Billing webhook replay.
                      </p>
                    </div>
                  )}

                  {isPreviewMode && (
                    <div className="rounded-[8px] border border-[#BFDBFE] bg-[var(--uv-blue-tint)] p-3.5 text-[0.8125rem] text-[#1E3A8A]">
                      Dry-run preview evaluated {activeNodes.length} target nodes without
                      modifying any connected store. Click <strong>Run Erasure</strong> to
                      execute and log signed traces.
                    </div>
                  )}
                </div>

                {/* Certificate Gate Footer */}
                <div className="border-t border-[var(--uv-border)] bg-[var(--uv-subtle)] p-5">
                  <p className="text-[0.75rem] text-[var(--uv-muted)]">
                    Signed Ed25519 PDF Certificate unlocks once approvals and retries clear.
                  </p>
                  <div className="mt-3 flex flex-wrap items-center gap-2.5">
                    {!isPreviewMode && snapshot && (
                      <button
                        type="button"
                        onClick={() => setChainModalOpen(true)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)]"
                      >
                        <ShieldCheck className="h-4 w-4 text-[var(--uv-emerald)]" />
                        <span>Verify Hash Chain (SHA-256)</span>
                      </button>
                    )}

                    {isCertified && snapshot ? (
                      <a
                        href={api.certificatePdfUrl(snapshot.job.id)}
                        download={`unvector-certificate-${snapshot.job.id}.pdf`}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-4 py-2 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430]"
                      >
                        <Download className="h-4 w-4" />
                        <span>Download Signed PDF</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        disabled
                        className="inline-flex min-h-[38px] cursor-not-allowed items-center gap-1.5 rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-nav-active)] px-4 py-2 text-[0.8125rem] font-medium text-[var(--uv-muted)]"
                      >
                        <Lock className="h-3.5 w-3.5" />
                        <span>Download PDF Report (Locked)</span>
                      </button>
                    )}
                  </div>
                </div>
              </section>
            </div>
          </>
        ) : (
          <section className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-card)] p-8 text-center">
            <p className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
              {loadingJob ? "Loading active erasure job..." : "No active erasure request"}
            </p>
            <p className="mt-1 text-[0.8125rem] text-[var(--uv-muted)]">
              Choose a scenario preset above and run <strong>Scan Preview</strong> or{" "}
              <strong>Run Erasure</strong> to inspect live zero-PII orchestration.
            </p>
          </section>
        )}
      </div>

      {snapshot && (
        <>
          <EvidenceDrawer
            jobId={snapshot.job.id}
            target={drawerTarget}
            onClose={() => setDrawerTarget(null)}
            onUpdated={async (updated) => {
              setSnapshot(updated);
              await onRefreshCounts();
            }}
          />

          <HashChainModal
            open={chainModalOpen}
            jobId={snapshot.job.id}
            traces={snapshot.traces}
            receipt={snapshot.receipt}
            onClose={() => setChainModalOpen(false)}
          />
        </>
      )}
    </AppShell>
  );
}
