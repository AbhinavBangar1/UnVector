import { useEffect, useState } from "react";
import type { ConnectorType, PolicyAction } from "@unvector/shared";
import { Activity, CheckCircle2, KeyRound, ShieldCheck, X } from "lucide-react";
import { api, type PublicIntegration } from "../lib/api";
import { ConnectorLogo } from "./ConnectorLogo";

export type ConnectorDrawerMode =
  | { kind: "edit"; integration: PublicIntegration }
  | { kind: "create" };

interface ConnectorDrawerProps {
  mode: ConnectorDrawerMode | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const CONNECTOR_TYPE_OPTIONS: Array<{ value: ConnectorType; label: string }> = [
  { value: "POSTGRES", label: "Supabase / PostgreSQL" },
  { value: "UPSTASH_VECTOR", label: "Upstash Vector" },
  { value: "HUBSPOT_CRM", label: "HubSpot CRM" },
  { value: "R2_LOGS", label: "Cloudflare R2" },
  { value: "STRIPE", label: "Stripe" },
  { value: "POSTHOG", label: "PostHog" },
  { value: "AWS_S3", label: "Amazon S3" },
  { value: "CUSTOM_WEBHOOK", label: "Custom Webhook" },
];

export function ConnectorDrawer({ mode, onClose, onSaved }: ConnectorDrawerProps) {
  const isEdit = mode?.kind === "edit";
  const current = mode?.kind === "edit" ? mode.integration : null;

  const [name, setName] = useState("");
  const [connectorType, setConnectorType] = useState<ConnectorType>("POSTGRES");
  const [endpoint, setEndpoint] = useState("");
  const [lookupKey, setLookupKey] = useState("subject_hash");
  const [defaultPolicy, setDefaultPolicy] = useState<PolicyAction>("ERASE");
  const [apiToken, setApiToken] = useState("");
  const [simulate429, setSimulate429] = useState(false);
  const [simulateResidual, setSimulateResidual] = useState(false);

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    message?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setTestResult(null);
    setApiToken("");
    if (mode?.kind === "edit") {
      const i = mode.integration;
      setName(i.name);
      setConnectorType(i.connectorType);
      setEndpoint(i.endpoint ?? "");
      setLookupKey(i.lookupKey);
      setDefaultPolicy(i.defaultPolicy);
      setSimulate429(Boolean(i.metadata?.simulateHttp429));
      setSimulateResidual(Boolean(i.metadata?.simulateResidualChunk));
    } else if (mode?.kind === "create") {
      setName("");
      setConnectorType("CUSTOM_WEBHOOK");
      setEndpoint("");
      setLookupKey("subject_hash");
      setDefaultPolicy("ERASE");
      setSimulate429(false);
      setSimulateResidual(false);
    }
  }, [mode]);

  useEffect(() => {
    if (!mode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mode, onClose]);

  if (!mode) return null;

  const handleTest = async () => {
    if (!current) return;
    setTesting(true);
    setError(null);
    try {
      const res = await api.testIntegration(current.id);
      setTestResult(res);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Health check failed");
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const nextMetadata: Record<string, unknown> = {
        ...(current?.metadata ?? {}),
        simulateHttp429: simulate429,
        simulateResidualChunk: simulateResidual,
      };
      const credentials = apiToken.trim() ? { apiKey: apiToken.trim() } : undefined;

      if (isEdit && current && !current.id.startsWith("template-")) {
        await api.updateIntegration(current.id, {
          name: name.trim() || current.name,
          endpoint: endpoint.trim() || undefined,
          lookupKey: lookupKey.trim() || "subject_hash",
          defaultPolicy,
          status: "CONNECTED",
          metadata: nextMetadata,
          ...(credentials ? { credentials } : {}),
        });
      } else {
        if (!name.trim()) {
          setError("Enter a name for this data source.");
          setSaving(false);
          return;
        }
        await api.createIntegration({
          name: name.trim(),
          connectorType,
          endpoint: endpoint.trim() || undefined,
          lookupKey: lookupKey.trim() || "subject_hash",
          defaultPolicy,
          credentials: credentials ?? {},
          metadata: nextMetadata,
        });
      }

      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save integration");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label={isEdit ? "Configure Integration" : "Connect Data Source"}
    >
      <div
        className="fixed inset-0 bg-[#0B0F17]/30 backdrop-blur-[1px]"
        onClick={onClose}
      />

      <aside className="relative z-10 flex h-full w-full max-w-[480px] flex-col border-l border-[var(--uv-border)] bg-[var(--uv-card)] shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--uv-border)] px-6 py-4">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)]">
              <ConnectorLogo type={connectorType} size={22} />
            </div>
            <div>
              <p className="text-[0.75rem] font-medium text-[var(--uv-muted)]">
                {isEdit ? "Connector Configuration" : "New Data Source"}
              </p>
              <h2 className="text-[1rem] font-semibold text-[var(--uv-ink)]">
                {isEdit ? current?.name : "Connect Data Source"}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[7px] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
            aria-label="Close drawer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Form Body */}
        <form id="connector-form" onSubmit={handleSubmit} className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {isEdit && current && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3.5">
              <div>
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      current.status === "CONNECTED"
                        ? "bg-[var(--uv-emerald)]"
                        : current.status === "ERROR"
                          ? "bg-[var(--uv-red)]"
                          : "bg-[var(--uv-muted)]"
                    }`}
                  />
                  <span className="text-[0.8125rem] font-medium text-[var(--uv-ink)]">
                    {current.status === "CONNECTED"
                      ? "Connected"
                      : current.status === "ERROR"
                        ? "Error"
                        : "Disabled"}
                  </span>
                  {(testResult?.latencyMs ?? current.lastLatencyMs) != null && (
                    <span className="font-mono text-[0.75rem] text-[var(--uv-muted)]">
                      · {testResult?.latencyMs ?? current.lastLatencyMs}ms
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-[0.75rem] text-[var(--uv-muted)]">
                  Write: Scoped · Verify: Read-Only
                </p>
              </div>

              <button
                type="button"
                disabled={testing}
                onClick={handleTest}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3 py-1.5 text-[0.75rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)] disabled:opacity-50"
              >
                <Activity className="h-3.5 w-3.5 text-[var(--uv-emerald)]" />
                <span>{testing ? "Testing..." : "Test Connection"}</span>
              </button>
            </div>
          )}

          {testResult && (
            <div
              className={[
                "flex items-center gap-2 rounded-[7px] border px-3.5 py-2.5 text-[0.8125rem]",
                testResult.ok
                  ? "border-[#A7F3D0] bg-[var(--uv-emerald-tint)] text-[var(--uv-emerald)]"
                  : "border-[#FECACA] bg-[var(--uv-red-tint)] text-[var(--uv-red)]",
              ].join(" ")}
            >
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>
                {testResult.ok
                  ? `Health check passed in ${testResult.latencyMs}ms`
                  : testResult.message ?? "Health check reported an issue"}
              </span>
            </div>
          )}

          {!isEdit && (
            <div>
              <label
                htmlFor="conn-type"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Connector Type
              </label>
              <select
                id="conn-type"
                value={connectorType}
                onChange={(e) => setConnectorType(e.target.value as ConnectorType)}
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              >
                {CONNECTOR_TYPE_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label
              htmlFor="conn-name"
              className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
            >
              Display Name
            </label>
            <input
              id="conn-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Production Postgres"
              className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
            />
          </div>

          <div>
            <label
              htmlFor="conn-endpoint"
              className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
            >
              Endpoint / Resource URI
            </label>
            <input
              id="conn-endpoint"
              type="text"
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
              placeholder="https://api.service.com/v1"
              className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="conn-lookup"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Lookup Key
              </label>
              <input
                id="conn-lookup"
                type="text"
                value={lookupKey}
                onChange={(e) => setLookupKey(e.target.value)}
                placeholder="subject_hash"
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>

            <div>
              <label
                htmlFor="conn-policy"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Default Policy
              </label>
              <select
                id="conn-policy"
                value={defaultPolicy}
                onChange={(e) => setDefaultPolicy(e.target.value as PolicyAction)}
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
              >
                <option value="ERASE">ERASE</option>
                <option value="ANONYMIZE_RETAIN">ANONYMIZE_RETAIN</option>
                <option value="HOLD_BLOCKED">HOLD_BLOCKED</option>
              </select>
            </div>
          </div>

          <div className="rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3.5">
            <div className="flex items-center gap-2 text-[0.8125rem] font-medium text-[var(--uv-ink)]">
              <KeyRound className="h-3.5 w-3.5 text-[var(--uv-muted)]" />
              <span>AES-256-GCM Encrypted Credentials</span>
            </div>
            <p className="mt-1 text-[0.75rem] text-[var(--uv-muted)]">
              {current?.credentialKeys.length
                ? `Stored keys: ${current.credentialKeys.join(", ")} (never returned in plaintext).`
                : "Enter an API key or secret token to store encrypted at rest."}
            </p>
            <input
              type="password"
              value={apiToken}
              onChange={(e) => setApiToken(e.target.value)}
              placeholder={
                isEdit ? "Leave blank to keep existing credentials" : "Enter API token or secret"
              }
              aria-label="API token or secret"
              className="mt-2.5 h-[38px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
            />
          </div>

          {/* Demo Fault-Simulation Controls */}
          <div className="space-y-2.5 rounded-[8px] border border-[var(--uv-border)] p-3.5">
            <div className="flex items-center gap-2 text-[0.8125rem] font-medium text-[var(--uv-ink)]">
              <ShieldCheck className="h-3.5 w-3.5 text-[var(--uv-muted)]" />
              <span>Resilience & Fault Simulation</span>
            </div>

            <label className="flex cursor-pointer items-center justify-between gap-3 text-[0.8125rem] text-[var(--uv-ink-soft)]">
              <span>Simulate HTTP 429 rate-limit backoff</span>
              <input
                type="checkbox"
                checked={simulate429}
                onChange={(e) => setSimulate429(e.target.checked)}
                className="h-4 w-4 accent-[var(--uv-ink)]"
              />
            </label>

            <label className="flex cursor-pointer items-center justify-between gap-3 text-[0.8125rem] text-[var(--uv-ink-soft)]">
              <span>Simulate unmerged segment residual</span>
              <input
                type="checkbox"
                checked={simulateResidual}
                onChange={(e) => setSimulateResidual(e.target.checked)}
                className="h-4 w-4 accent-[var(--uv-ink)]"
              />
            </label>
          </div>

          {error && (
            <div className="rounded-[7px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2.5 text-[0.8125rem] text-[var(--uv-red)]">
              {error}
            </div>
          )}
        </form>

        {/* Footer */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--uv-border)] bg-[var(--uv-subtle)] px-6 py-4">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex min-h-[38px] items-center rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-nav-active)]"
          >
            Cancel
          </button>
          <button
            type="submit"
            form="connector-form"
            disabled={saving}
            className="inline-flex min-h-[38px] items-center rounded-[7px] bg-[var(--uv-brand)] px-4 py-1.5 text-[0.8125rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
          >
            {saving
              ? "Saving..."
              : isEdit
                ? "Save Configuration"
                : "Connect Source"}
          </button>
        </div>
      </aside>
    </div>
  );
}
