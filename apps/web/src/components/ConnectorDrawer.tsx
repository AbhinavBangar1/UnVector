import { useEffect, useState } from "react";
import type { ConnectorType, PolicyAction } from "@unvector/shared";
import { Activity, CheckCircle2, KeyRound, X } from "lucide-react";
import { api, type PublicIntegration } from "../lib/api";
import { ConnectorLogo } from "./ConnectorLogo";
import { SelectField } from "./SelectField";

export type ConnectorDrawerMode =
  | { kind: "edit"; integration: PublicIntegration }
  | { kind: "create" };

interface ConnectorDrawerProps {
  mode: ConnectorDrawerMode | null;
  onClose: () => void;
  onSaved: () => Promise<void>;
}

const CONNECTOR_HINTS: Record<ConnectorType, string> = {
  POSTGRES:
    "Supabase: Connect → Session pooler (IPv4) URI. Direct db.*.supabase.co (IPv6) will fail on Render.",
  SUPABASE_STORAGE:
    "Supabase: Project Settings → API → copy Project URL and Service Role Key.",
  UPSTASH_VECTOR:
    "Upstash Console → Vector → Connect → copy REST URL and full-access REST Token.",
  HUBSPOT_CRM:
    "HubSpot → Settings → Integrations → Private Apps / Service Keys (scopes: crm.objects.contacts.read & write).",
  STRIPE:
    "Stripe Dashboard → Developers → API keys → Secret or Restricted key with Customers read/write.",
  POSTHOG:
    "PostHog → Settings → Personal API Keys (phx_..., not phc_ ingest key) + numeric Project ID.",
  R2_LOGS:
    "Cloudflare → R2 → Manage R2 API Tokens (Object Read & Write) + Account R2 S3 endpoint.",
  AWS_S3:
    "AWS IAM credentials with s3:ListBucket, s3:GetObject, s3:PutObject, and s3:DeleteObject.",
  CUSTOM_WEBHOOK:
    "Optional Bearer token sent in the Authorization header to your erasure webhook.",
};

const CONNECTOR_TYPE_OPTIONS: Array<{ value: ConnectorType; label: string }> = [
  { value: "POSTGRES", label: "Supabase / PostgreSQL" },
  { value: "SUPABASE_STORAGE", label: "Supabase Storage Bucket" },
  { value: "UPSTASH_VECTOR", label: "Upstash Vector" },
  { value: "HUBSPOT_CRM", label: "HubSpot CRM" },
  { value: "STRIPE", label: "Stripe" },
  { value: "POSTHOG", label: "PostHog" },
  { value: "R2_LOGS", label: "Cloudflare R2" },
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
  const [bucket, setBucket] = useState("");
  const [region, setRegion] = useState("");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretAccessKey, setSecretAccessKey] = useState("");
  const [projectId, setProjectId] = useState("");

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    latencyMs: number;
    detail?: string;
    message?: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setError(null);
    setTestResult(null);
    setApiToken("");
    setAccessKeyId("");
    setSecretAccessKey("");
    if (mode?.kind === "edit") {
      const i = mode.integration;
      setName(i.name);
      setConnectorType(i.connectorType);
      setEndpoint(i.endpoint ?? "");
      setLookupKey(i.lookupKey);
      setDefaultPolicy(i.defaultPolicy);
      setBucket(String(i.metadata?.bucket ?? (i.connectorType === "SUPABASE_STORAGE" ? "unvector-attachments" : "")));
      setRegion(String(i.metadata?.region ?? (i.connectorType === "R2_LOGS" ? "auto" : "us-east-1")));
      setProjectId(String(i.metadata?.projectId ?? ""));
    } else if (mode?.kind === "create") {
      setName("");
      setConnectorType("POSTGRES");
      setEndpoint("");
      setLookupKey("subject_hash");
      setDefaultPolicy("ERASE");
      setBucket("");
      setRegion("us-east-1");
      setProjectId("");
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
      const probe = res.probe ?? {
        ok: Boolean(res.ok),
        latencyMs: res.latencyMs ?? 0,
        detail: res.detail ?? res.message,
      };
      setTestResult(probe);
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Health check failed");
    } finally {
      setTesting(false);
    }
  };

  const isS3Family = connectorType === "R2_LOGS" || connectorType === "AWS_S3";
  const showEndpoint =
    connectorType === "UPSTASH_VECTOR" ||
    connectorType === "POSTHOG" ||
    connectorType === "SUPABASE_STORAGE" ||
    connectorType === "R2_LOGS" ||
    connectorType === "AWS_S3" ||
    connectorType === "CUSTOM_WEBHOOK";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const nextMetadata: Record<string, unknown> = {
        ...(current?.metadata ?? {}),
      };
      if (connectorType === "POSTHOG" && projectId.trim()) {
        nextMetadata.projectId = projectId.trim();
      }
      if (isS3Family || connectorType === "SUPABASE_STORAGE") {
        if (bucket.trim()) nextMetadata.bucket = bucket.trim();
        if (isS3Family && region.trim()) nextMetadata.region = region.trim();
      }

      let credentials: Record<string, string> | undefined;
      if (isS3Family) {
        if (accessKeyId.trim() || secretAccessKey.trim() || bucket.trim()) {
          const nextCreds: Record<string, string> = {};
          if (accessKeyId.trim()) nextCreds.accessKeyId = accessKeyId.trim();
          if (secretAccessKey.trim()) nextCreds.secretAccessKey = secretAccessKey.trim();
          if (bucket.trim()) nextCreds.bucket = bucket.trim();
          if (region.trim()) nextCreds.region = region.trim();
          if (Object.keys(nextCreds).length > 0) credentials = nextCreds;
        }
      } else if (apiToken.trim()) {
        switch (connectorType) {
          case "POSTGRES":
            credentials = { connectionString: apiToken.trim() };
            break;
          case "UPSTASH_VECTOR":
            credentials = { token: apiToken.trim() };
            break;
          case "HUBSPOT_CRM":
            credentials = { accessToken: apiToken.trim() };
            break;
          case "STRIPE":
            credentials = { secretKey: apiToken.trim() };
            break;
          case "SUPABASE_STORAGE":
            credentials = { serviceRoleKey: apiToken.trim() };
            break;
          case "CUSTOM_WEBHOOK":
            credentials = { bearerToken: apiToken.trim() };
            break;
          default:
            credentials = { apiKey: apiToken.trim() };
        }
      }

      const resolvedEndpoint = showEndpoint ? endpoint.trim() || undefined : undefined;

      if (isEdit && current && !current.id.startsWith("template-")) {
        await api.updateIntegration(current.id, {
          name: name.trim() || current.name,
          endpoint: resolvedEndpoint,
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
          endpoint: resolvedEndpoint,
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
        <form
          id="connector-form"
          onSubmit={handleSubmit}
          className="flex-1 space-y-5 overflow-y-auto px-6 py-5"
        >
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
                  ? `Health check passed in ${testResult.latencyMs}ms${testResult.detail ? ` — ${testResult.detail}` : ""}`
                  : testResult.detail ?? testResult.message ?? "Health check reported an issue"}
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
              <SelectField
                id="conn-type"
                value={connectorType}
                onChange={setConnectorType}
                options={CONNECTOR_TYPE_OPTIONS}
              />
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
              placeholder="e.g. Production Supabase"
              className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 text-[0.8125rem] text-[var(--uv-ink)]"
            />
          </div>

          {showEndpoint && (
            <div>
              <label
                htmlFor="conn-endpoint"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                {connectorType === "UPSTASH_VECTOR"
                  ? "Vector REST URL"
                  : connectorType === "POSTHOG"
                    ? "PostHog Host URL"
                    : connectorType === "SUPABASE_STORAGE"
                      ? "Supabase Project URL"
                      : connectorType === "R2_LOGS"
                        ? "R2 S3 Endpoint URL"
                        : connectorType === "AWS_S3"
                          ? "Custom S3 Endpoint (optional)"
                          : "Webhook Endpoint URL"}
              </label>
              <input
                id="conn-endpoint"
                type="text"
                value={endpoint}
                onChange={(e) => setEndpoint(e.target.value)}
                placeholder={
                  connectorType === "UPSTASH_VECTOR"
                    ? "https://your-index.upstash.io"
                    : connectorType === "POSTHOG"
                      ? "https://us.posthog.com"
                      : connectorType === "SUPABASE_STORAGE"
                        ? "https://your-ref.supabase.co"
                        : connectorType === "R2_LOGS"
                          ? "https://<account-id>.r2.cloudflarestorage.com"
                          : connectorType === "AWS_S3"
                            ? "Leave blank for standard AWS S3"
                            : "https://api.your-app.com/privacy/erasure"
                }
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>
          )}

          {(isS3Family || connectorType === "SUPABASE_STORAGE") && (
            <div className={isS3Family ? "grid grid-cols-1 gap-3 sm:grid-cols-2" : ""}>
              <div>
                <label
                  htmlFor="conn-bucket"
                  className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
                >
                  Bucket Name
                </label>
                <input
                  id="conn-bucket"
                  type="text"
                  value={bucket}
                  onChange={(e) => setBucket(e.target.value)}
                  placeholder={
                    connectorType === "SUPABASE_STORAGE"
                      ? "unvector-attachments"
                      : "my-bucket"
                  }
                  className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
                />
              </div>

              {isS3Family && (
                <div>
                  <label
                    htmlFor="conn-region"
                    className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
                  >
                    Region
                  </label>
                  <input
                    id="conn-region"
                    type="text"
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder={connectorType === "R2_LOGS" ? "auto" : "us-east-1"}
                    className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
                  />
                </div>
              )}
            </div>
          )}

          {connectorType === "POSTHOG" && (
            <div>
              <label
                htmlFor="conn-project-id"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Project ID
              </label>
              <input
                id="conn-project-id"
                type="text"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                placeholder="@current or numeric project ID"
                className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            </div>
          )}

          <div
            className={
              connectorType === "CUSTOM_WEBHOOK"
                ? "grid grid-cols-1 gap-3 sm:grid-cols-2"
                : ""
            }
          >
            {connectorType === "CUSTOM_WEBHOOK" && (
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
                  placeholder="email or user_id"
                  className="h-[40px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
                />
              </div>
            )}

            <div>
              <label
                htmlFor="conn-policy"
                className="mb-1.5 block text-[0.8125rem] font-medium text-[var(--uv-ink)]"
              >
                Default Policy
              </label>
              <SelectField
                id="conn-policy"
                value={defaultPolicy}
                onChange={setDefaultPolicy}
                options={[
                  { value: "ERASE", label: "ERASE" },
                  { value: "ANONYMIZE_RETAIN", label: "ANONYMIZE_RETAIN" },
                  { value: "HOLD_BLOCKED", label: "HOLD_BLOCKED" },
                ]}
              />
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
                : CONNECTOR_HINTS[connectorType]}
            </p>
            {current?.credentialKeys.length ? (
              <p className="mt-1 text-[0.72rem] text-[var(--uv-muted)]">
                {CONNECTOR_HINTS[connectorType]}
              </p>
            ) : null}

            {isS3Family ? (
              <div className="mt-2.5 space-y-2.5">
                <input
                  type="text"
                  value={accessKeyId}
                  onChange={(e) => setAccessKeyId(e.target.value)}
                  placeholder={isEdit ? "Access Key ID (leave blank to keep)" : "Access Key ID"}
                  aria-label="Access Key ID"
                  className="h-[38px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
                />
                <input
                  type="password"
                  value={secretAccessKey}
                  onChange={(e) => setSecretAccessKey(e.target.value)}
                  placeholder={
                    isEdit ? "Secret Access Key (leave blank to keep)" : "Secret Access Key"
                  }
                  aria-label="Secret Access Key"
                  className="h-[38px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
                />
              </div>
            ) : (
              <input
                type="password"
                value={apiToken}
                onChange={(e) => setApiToken(e.target.value)}
                placeholder={
                  isEdit
                    ? "Leave blank to keep existing credentials"
                    : connectorType === "POSTGRES"
                      ? "postgresql://postgres:password@host:5432/postgres"
                      : connectorType === "UPSTASH_VECTOR"
                        ? "Upstash REST Token"
                        : connectorType === "HUBSPOT_CRM"
                          ? "pat-na1-... (Private App Access Token)"
                          : connectorType === "STRIPE"
                            ? "sk_test_... or rk_live_..."
                            : connectorType === "POSTHOG"
                              ? "phx_... (Personal API Key)"
                              : connectorType === "SUPABASE_STORAGE"
                                ? "Service Role Key (eyJ... or sb_secret_...)"
                                : "Bearer token or secret"
                }
                aria-label="API token or secret"
                className="mt-2.5 h-[38px] w-full rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
              />
            )}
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
