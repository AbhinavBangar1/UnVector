import { useState, type ReactNode } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Check, Copy } from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import { SelectField } from "../components/SelectField";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

type DocSectionId =
  | "overview"
  | "authentication"
  | "create-request"
  | "preview-scan"
  | "job-status"
  | "signed-receipt"
  | "webhooks"
  | "mcp-server";

interface DocNavGroup {
  group: string;
  items: Array<{ id: DocSectionId; label: string }>;
}

const DOC_NAV_GROUPS: DocNavGroup[] = [
  {
    group: "Get started",
    items: [
      { id: "overview", label: "Overview" },
      { id: "authentication", label: "Authentication" },
    ],
  },
  {
    group: "REST API",
    items: [
      { id: "create-request", label: "Create an erasure request" },
      { id: "preview-scan", label: "Preview a scan" },
      { id: "job-status", label: "Get job status" },
      { id: "signed-receipt", label: "Get the signed receipt" },
      { id: "webhooks", label: "Webhooks" },
    ],
  },
  {
    group: "Agents",
    items: [{ id: "mcp-server", label: "MCP server" }],
  },
];

const VALID_SECTIONS = new Set<DocSectionId>(
  DOC_NAV_GROUPS.flatMap((g) => g.items.map((i) => i.id))
);

function CalloutBar({ prefix, text }: { prefix: string; text: string }) {
  return (
    <div className="rounded-[6px] border border-[var(--uv-border)] border-l-[3px] border-l-[var(--uv-blue)] bg-[#F8FAFC] px-4 py-3 font-mono text-[0.8125rem] leading-relaxed">
      <span className="mr-3 font-semibold text-[var(--uv-blue)]">{prefix}</span>
      <span className="break-all text-[var(--uv-ink)]">{text}</span>
    </div>
  );
}

function DocsCodeBlock({ code, title = "terminal" }: { code: string; title?: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  return (
    <div className="w-full max-w-[660px] overflow-hidden rounded-[10px] border border-[var(--uv-border-strong)] bg-[#FAF9F6] shadow-xs">
      <div className="flex items-center justify-between border-b border-[var(--uv-border)] bg-[#ECEEF2] px-3.5 py-2 select-none">
        <div className="flex items-center gap-1.5" aria-hidden="true">
          <span className="h-2.5 w-2.5 rounded-full bg-[#FF5F56]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#FFBD2E]" />
          <span className="h-2.5 w-2.5 rounded-full bg-[#27C93F]" />
        </div>
        <span className="font-mono text-[0.71875rem] font-medium text-[#4B5563]">
          {title}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex min-h-[26px] items-center gap-1 rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-2 py-0.5 text-[0.71875rem] font-medium text-[var(--uv-ink-soft)] hover:text-[var(--uv-ink)]"
          aria-label="Copy code snippet"
        >
          {copied ? (
            <>
              <Check className="h-3 w-3 text-[var(--uv-emerald)]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="overflow-x-auto p-4 font-mono text-[0.78125rem] leading-[1.6] text-[#111827]">
        {code}
      </pre>
    </div>
  );
}

function DocsTable({
  headers,
  rows,
}: {
  headers: string[];
  rows: Array<ReactNode[]>;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-center">
        <thead>
          <tr className="border-b border-[var(--uv-border)] text-[0.8125rem] font-semibold text-[var(--uv-muted)]">
            {headers.map((h) => (
              <th key={h} className="py-2.5 pr-6 first:pl-0 last:pr-0">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-[var(--uv-border)] text-[0.84375rem] text-[#374151]">
          {rows.map((cells, idx) => (
            <tr key={idx}>
              {cells.map((cell, cIdx) => (
                <td
                  key={cIdx}
                  className="py-3 pr-6 align-top first:pl-0 last:pr-0"
                >
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DocsPage({ counts }: PageProps) {
  const { section } = useParams<{ section?: string }>();
  const navigate = useNavigate();

  const activeSection: DocSectionId =
    section && VALID_SECTIONS.has(section as DocSectionId)
      ? (section as DocSectionId)
      : "overview";

  const renderSection = () => {
    switch (activeSection) {
      case "overview":
        return (
          <article className="space-y-9">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Overview
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                UnVector processes data erasure requests across your connected data
                stores and produces a{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  signed proof of what happened
                </strong>
                . Use the{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">REST API</strong>{" "}
                from your backend, or the{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">MCP server</strong>{" "}
                from an AI agent.
              </p>
            </header>

            <section className="space-y-3">
              <h2 className="text-[1.125rem] font-bold text-[var(--uv-ink)]">
                How a request runs
              </h2>
              <DocsTable
                headers={["Stage", "What happens"]}
                rows={[
                  [
                    <span className="font-semibold text-[var(--uv-ink)]">Discovery</span>,
                    <>
                      Finds the subject’s records across{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        active connectors
                      </strong>
                      .
                    </>,
                  ],
                  [
                    <span className="font-semibold text-[var(--uv-ink)]">
                      Policy Gatekeeper
                    </span>,
                    <>
                      Applies policy, including{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        legal holds and tax retention
                      </strong>
                      .
                    </>,
                  ],
                  [
                    <span className="font-semibold text-[var(--uv-ink)]">Execution</span>,
                    <>
                      Runs the erasure plan as a{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        dependency graph
                      </strong>
                      .
                    </>,
                  ],
                  [
                    <span className="font-semibold text-[var(--uv-ink)]">
                      Adversarial Verification
                    </span>,
                    <>
                      Checks the outcome{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        before the receipt unlocks
                      </strong>
                      .
                    </>,
                  ],
                ]}
              />
            </section>

            <section className="space-y-3">
              <h2 className="text-[1.125rem] font-bold text-[var(--uv-ink)]">
                Choose an interface
              </h2>
              <DocsTable
                headers={["Interface", "Use it when"]}
                rows={[
                  [
                    <Link
                      to="/docs/create-request"
                      className="font-semibold text-[var(--uv-blue)] underline underline-offset-4 hover:text-[#1D4ED8]"
                    >
                      REST API
                    </Link>,
                    "Your product handles actions such as “Delete my account”.",
                  ],
                  [
                    <Link
                      to="/docs/mcp-server"
                      className="font-semibold text-[var(--uv-blue)] underline underline-offset-4 hover:text-[#1D4ED8]"
                    >
                      MCP server
                    </Link>,
                    "A support or compliance agent starts or checks requests.",
                  ],
                ]}
              />
            </section>
          </article>
        );

      case "authentication":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Authentication
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                Every{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  /api/v1/*
                </code>{" "}
                endpoint requires a{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  bearer token
                </strong>
                .
              </p>
            </header>

            <CalloutBar
              prefix="Header"
              text="Authorization: Bearer <UNVECTOR_API_KEY>"
            />

            <DocsCodeBlock
              title="curl"
              code={`curl https://YOUR_UNVECTOR_HOST/api/v1/erasure/JOB_ID \\\n  -H "Authorization: Bearer $UNVECTOR_API_KEY"`}
            />

            <p className="text-[0.90625rem] leading-[1.6] text-[#374151]">
              <strong className="font-semibold text-[var(--uv-ink)]">
                Keep the key on your server.
              </strong>{" "}
              Never ship it in browser or mobile code.
            </p>

            <section className="space-y-2.5 pt-2">
              <h2 className="text-[1.125rem] font-bold text-[var(--uv-ink)]">
                How identifiers are handled
              </h2>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                Raw identifiers are{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  hashed in memory with HMAC-SHA256
                </strong>
                . They are{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  never stored or returned
                </strong>
                . Responses refer to the person by{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  subject_hash
                </code>
                .
              </p>
            </section>
          </article>
        );

      case "create-request":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Create an erasure request
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                Starts an erasure job across{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  all active connectors
                </strong>
                . Call it when a customer asks to delete their account or data.
              </p>
            </header>

            <CalloutBar prefix="POST" text="/api/v1/erasure" />

            <section className="space-y-3">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Headers
              </h2>
              <DocsTable
                headers={["Name", "Required", "Description"]}
                rows={[
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      Authorization
                    </code>,
                    <strong className="font-semibold text-[var(--uv-ink)]">Yes</strong>,
                    <>
                      <strong className="font-semibold text-[var(--uv-ink)]">Bearer</strong>{" "}
                      API key.
                    </>,
                  ],
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      Idempotency-Key
                    </code>,
                    "No",
                    <>
                      A replay returns the{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        existing job without running deletions again
                      </strong>
                      .
                    </>,
                  ],
                ]}
              />
            </section>

            <section className="space-y-4">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Body
              </h2>
              <DocsTable
                headers={["Field", "Values"]}
                rows={[
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      identifier_type
                    </code>,
                    <code className="font-mono text-[0.78125rem] font-medium text-[#374151]">
                      EMAIL, USER_ID, PHONE, EXTERNAL_ID
                    </code>,
                  ],
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      identifier
                    </code>,
                    "The value to erase.",
                  ],
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      jurisdiction
                    </code>,
                    <code className="font-mono text-[0.78125rem] font-medium text-[#374151]">
                      GLOBAL, GDPR_ART_17, CCPA_DELETE, DPDP_INDIA, LGPD_BRAZIL
                    </code>,
                  ],
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      profile
                    </code>,
                    <code className="font-mono text-[0.78125rem] font-medium text-[#374151]">
                      NONE, STALE_VECTOR_RESIDUAL, CRM_429_AND_503_RECOVERY,
                      TAX_RETENTION_AND_LEGAL_HOLD, POSTHOG_ASYNC_POLLING
                    </code>,
                  ],
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      origin
                    </code>,
                    <code className="font-mono text-[0.78125rem] font-medium text-[#374151]">
                      API or MCP
                    </code>,
                  ],
                  [
                    <code className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                      webhook_url
                    </code>,
                    "Optional callback URL.",
                  ],
                ]}
              />

              <DocsCodeBlock
                title="request.json"
                code={`{\n  "identifier_type": "EMAIL",\n  "identifier": "person@example.com",\n  "jurisdiction": "GDPR_ART_17",\n  "profile": "NONE",\n  "origin": "API",\n  "webhook_url": "https://app.example.com/hooks/unvector"\n}`}
              />
            </section>

            <section className="space-y-3">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Response
              </h2>
              <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  202 Accepted
                </code>
                , or{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  200 OK
                </code>{" "}
                if the job clears immediately.{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  status
                </code>{" "}
                is{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  NEEDS_ACTION
                </code>
                ,{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  FAILED_CHECK
                </code>{" "}
                or{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  COMPLETED
                </code>
                .
              </p>

              <DocsCodeBlock
                title="response.json"
                code={`{\n  "job_id": "cf50d502-676b-4649-9ada-8e5e778f4ab0",\n  "subject_hash": "v1:7ef85e3b5658f7fc...",\n  "origin": "API",\n  "status": "NEEDS_ACTION",\n  "summary": { "total": 10, "deleted": 5, "anonymized": 4, "quarantined": 1 },\n  "poll_url": "/api/v1/erasure/cf50d502-...",\n  "receipt_url": "/api/v1/erasure/cf50d502-.../receipt"\n}`}
              />
            </section>
          </article>
        );

      case "preview-scan":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Preview a scan
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                A <strong className="font-semibold text-[var(--uv-ink)]">read-only dry run</strong>. See which records would be erased, anonymized or
                held for DPO approval.{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  Nothing is changed.
                </strong>
              </p>
            </header>

            <CalloutBar prefix="POST" text="/api/v1/erasure/preview" />

            <section className="space-y-2">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Body
              </h2>
              <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  identifier_type
                </code>{" "}
                and{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  identifier
                </code>{" "}
                are <strong className="font-semibold text-[var(--uv-ink)]">required</strong>.{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  jurisdiction
                </code>{" "}
                and{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  profile
                </code>{" "}
                are optional.
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Response: 200 OK
              </h2>
              <DocsCodeBlock
                title="preview.json"
                code={`{\n  "preview": true,\n  "subject_hash": "v1:7ef85e...",\n  "discovered_count": 18,\n  "summary": { "erase": 5, "anonymize_retain": 4, "hold_blocked": 0 },\n  "requires_hitl_approval": true,\n  "stores": [ ... ]\n}`}
              />
              <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  requires_hitl_approval
                </code>{" "}
                means{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  a person must approve part of the request
                </strong>
                .
              </p>
            </section>
          </article>
        );

      case "job-status":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Get job status
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                Check whether a job{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  completed or paused
                </strong>{" "}
                on a legal hold or quarantined vector residual. Also reports whether the{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  audit log hash chain is intact
                </strong>
                .
              </p>
            </header>

            <CalloutBar prefix="GET" text="/api/v1/erasure/:id" />

            <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
              <code className="font-mono font-semibold text-[var(--uv-ink)]">id</code>{" "}
              is the job UUID. Returns{" "}
              <code className="font-mono font-semibold text-[var(--uv-ink)]">
                200 OK
              </code>{" "}
              or{" "}
              <code className="font-mono font-semibold text-[var(--uv-ink)]">
                404 Not Found
              </code>
              .
            </p>

            <DocsCodeBlock
              title="status.json"
              code={`{\n  "job_id": "cf50d502-...",\n  "subject_hash": "v1:7ef85e...",\n  "origin": "API",\n  "status": "NEEDS_ACTION",\n  "sources_scanned": 7,\n  "deleted_count": 5,\n  "pending_approvals": [\n    { "node_id": "...", "store": "POSTGRES", "entity": "app_orders", "reason": "..." }\n  ],\n  "quarantined_items": [\n    { "node_id": "...", "store": "UPSTASH_VECTOR", "entity": "rag_chunks", "score": 0.914 }\n  ],\n  "hash_chain_intact": true,\n  "certificate_unlocked": false\n}`}
            />
          </article>
        );

      case "signed-receipt":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Get the signed receipt
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                Returns the{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  SHA-256 hash chain and Ed25519 signature
                </strong>{" "}
                once all checks pass.
              </p>
            </header>

            <CalloutBar prefix="GET" text="/api/v1/erasure/:id/receipt" />

            <section className="space-y-2">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Unlocked: 200 OK
              </h2>
              <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
                A{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  SignedReceipt
                </code>{" "}
                with{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  merkleRoot
                </code>
                ,{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  signatureEd25519
                </code>
                ,{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  publicKeyId
                </code>
                ,{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  publicKeyPem
                </code>
                ,{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  zeroPiiVerified: true
                </code>{" "}
                and{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  traces[]
                </code>
                .
              </p>
            </section>

            <section className="space-y-3">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Locked: 409 Conflict
              </h2>
              <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
                A{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">
                  DPO approval or quarantine purge is still pending
                </strong>
                . Resolve it in the UnVector console, then request again.
              </p>
              <DocsCodeBlock
                title="error-409.json"
                code={`{\n  "error": "CERTIFICATE_LOCKED",\n  "status": "FAILED_CHECK",\n  "pending_approvals": [ ... ],\n  "quarantined_items": [ ... ]\n}`}
              />
            </section>
          </article>
        );

      case "webhooks":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                Webhooks
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                If you set{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  webhook_url
                </code>
                , UnVector calls it when a job reaches{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  NEEDS_ACTION
                </code>{" "}
                or{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  COMPLETED
                </code>
                .
              </p>
            </header>

            <section className="space-y-3">
              <h2 className="text-[1.0625rem] font-bold text-[var(--uv-ink)]">
                Signature
              </h2>
              <CalloutBar
                prefix="Header"
                text="X-UnVector-Signature: sha256=<hmac>"
              />
              <p className="text-[0.875rem] leading-[1.6] text-[#374151]">
                <strong className="font-semibold text-[var(--uv-ink)]">
                  Verify the HMAC before acting on a callback
                </strong>
                , and reject requests that don’t match.
              </p>
            </section>
          </article>
        );

      case "mcp-server":
        return (
          <article className="space-y-7">
            <header className="space-y-3">
              <h1 className="text-[1.75rem] font-bold tracking-[-0.02em] text-[var(--uv-ink)]">
                MCP server
              </h1>
              <p className="text-[0.90625rem] leading-[1.65] text-[#374151]">
                Lets AI agents preview, start and monitor erasures. It runs over{" "}
                <strong className="font-semibold text-[var(--uv-ink)]">stdio</strong>,
                authenticates to the REST API with{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  UNVECTOR_API_KEY
                </code>{" "}
                and tags requests with origin{" "}
                <code className="font-mono font-semibold text-[var(--uv-ink)]">
                  MCP
                </code>
                .
              </p>
            </header>

            <DocsCodeBlock title="shell" code="UNVECTOR_API_KEY=your_key npm run mcp" />

            <p className="text-[0.90625rem] leading-[1.6] text-[#374151]">
              <strong className="font-bold text-[var(--uv-ink)]">
                DPO sign-offs and force-purges are human-only.
              </strong>{" "}
              They happen in the web console.
            </p>

            <section className="space-y-3">
              <h2 className="text-[1.125rem] font-bold text-[var(--uv-ink)]">Tools</h2>
              <DocsTable
                headers={["Tool", "Input", "Returns"]}
                rows={[
                  [
                    <div>
                      <p className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                        unvector_scan_preview
                      </p>
                      <p className="mt-0.5 text-[0.75rem] font-semibold text-[var(--uv-muted)]">
                        Read-only
                      </p>
                    </div>,
                    <code className="block font-mono text-[0.78125rem] leading-relaxed text-[var(--uv-ink)]">
                      identifier_type, identifier, jurisdiction?, profile?
                    </code>,
                    <>
                      Record count, policy breakdown,{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        subject_hash
                      </strong>
                      ,{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        requires_hitl_approval
                      </strong>
                      .
                    </>,
                  ],
                  [
                    <div>
                      <p className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                        unvector_request_erasure
                      </p>
                      <p className="mt-0.5 text-[0.75rem] font-semibold text-[var(--uv-muted)]">
                        Starts a job
                      </p>
                    </div>,
                    <code className="block font-mono text-[0.78125rem] leading-relaxed text-[var(--uv-ink)]">
                      identifier_type, identifier, jurisdiction?, profile?, webhook_url?
                    </code>,
                    <>
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        job_id
                      </strong>
                      , subject_hash, origin, status, summary, poll_url, receipt_url. An{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        Idempotency-Key
                      </strong>{" "}
                      is generated for you.
                    </>,
                  ],
                  [
                    <div>
                      <p className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                        unvector_get_job_status
                      </p>
                      <p className="mt-0.5 text-[0.75rem] font-semibold text-[var(--uv-muted)]">
                        Poll
                      </p>
                    </div>,
                    <code className="block font-mono text-[0.78125rem] leading-relaxed text-[var(--uv-ink)]">
                      job_id
                    </code>,
                    <>
                      status, sources_scanned, deleted_count, pending_approvals,
                      quarantined_items,{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        hash_chain_intact
                      </strong>
                      ,{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        certificate_unlocked
                      </strong>
                      .
                    </>,
                  ],
                  [
                    <div>
                      <p className="font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                        unvector_verify_receipt
                      </p>
                      <p className="mt-0.5 text-[0.75rem] font-semibold text-[var(--uv-muted)]">
                        Verify
                      </p>
                    </div>,
                    <code className="block font-mono text-[0.78125rem] leading-relaxed text-[var(--uv-ink)]">
                      job_id
                    </code>,
                    <>
                      Signed receipt and hash-chain validity, or{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        locked: true
                      </strong>{" "}
                      with{" "}
                      <strong className="font-semibold text-[var(--uv-ink)]">
                        CERTIFICATE_LOCKED
                      </strong>{" "}
                      and what to review.
                    </>,
                  ],
                ]}
              />
            </section>
          </article>
        );
    }
  };

  return (
    <AppShell
      breadcrumb="Developers / Docs"
      title="UnVector Docs"
      counts={counts}
      fullBleed
    >
      <div className="flex flex-1 flex-col bg-[var(--uv-card)] lg:flex-row">
        {/* Column 2: Docs Sub-Sidebar (228px on desktop, horizontal bar/selector on <lg) */}
        <aside
          aria-label="Documentation sections"
          className="border-b border-[var(--uv-border)] bg-[var(--uv-canvas)] px-4 py-4 lg:sticky lg:top-0 lg:h-dvh lg:w-[228px] lg:shrink-0 lg:self-start lg:overflow-y-auto lg:border-b-0 lg:border-r lg:px-4 lg:py-6"
        >
          <p className="px-2 text-[0.9375rem] font-bold tracking-[-0.01em] text-[var(--uv-ink)]">
            UnVector Docs
          </p>

          {/* Compact mobile/tablet dropdown (<1024px inferred adaptation) */}
          <div className="mt-3 lg:hidden">
            <SelectField
              id="docs-section-select"
              ariaLabel="Choose documentation section"
              value={activeSection}
              onChange={(next) =>
                navigate(next === "overview" ? "/docs" : `/docs/${next}`)
              }
              buttonClassName="h-[44px] text-[0.875rem] font-medium"
              options={DOC_NAV_GROUPS.flatMap((g) =>
                g.items.map((item) => ({
                  value: item.id,
                  label: `${g.group} · ${item.label}`,
                }))
              )}
            />
          </div>

          {/* Desktop vertical navigation tree (228px rail) */}
          <nav aria-label="UnVector Docs index" className="mt-5 hidden space-y-5 lg:block">
            {DOC_NAV_GROUPS.map((group) => (
              <div key={group.group}>
                <p className="mb-2 px-2 text-[0.71875rem] font-semibold text-[var(--uv-muted)]">
                  {group.group}
                </p>
                <ul className="space-y-0.5">
                  {group.items.map((item) => {
                    const isAct = item.id === activeSection;
                    const to = item.id === "overview" ? "/docs" : `/docs/${item.id}`;
                    return (
                      <li key={item.id}>
                        <Link
                          to={to}
                          className={[
                            "flex min-h-[34px] items-center rounded-[6px] px-2.5 py-1.5 text-[0.8125rem] transition-colors",
                            isAct
                              ? "bg-[#EFECE6] font-semibold text-[var(--uv-ink)]"
                              : "text-[var(--uv-ink-soft)] hover:bg-[#EFECE6]/55 hover:text-[var(--uv-ink)]",
                          ].join(" ")}
                        >
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        {/* Column 3: Left-Aligned White-Theme Docs Data */}
        <div className="min-w-0 flex-1 bg-[var(--uv-card)] px-5 py-7 sm:px-10 sm:py-10 lg:px-[52px] lg:py-11">
          <div className="max-w-[820px]">{renderSection()}</div>
        </div>
      </div>
    </AppShell>
  );
}
