import { useCallback, useEffect, useState } from "react";
import {
  Check,
  Copy,
  KeyRound,
  RotateCw,
  ShieldCheck,
  Terminal,
} from "lucide-react";
import { AppShell, type ShellCounts } from "../components/AppShell";
import { TerminalBlock } from "../components/TerminalBlock";
import {
  api,
  type PublicSigningKeyInfo,
  type SigningKeysResponse,
} from "../lib/api";
import { formatDateTime, shortHash } from "../lib/format";

interface PageProps {
  counts: ShellCounts;
  onRefreshCounts: () => Promise<void>;
}

const OFFLINE_FALLBACK: SigningKeysResponse = {
  active: {
    keyId: "unvector-prod-key-v1",
    version: "v1",
    algorithm: "Ed25519",
    publicKeyPem:
      "-----BEGIN PUBLIC KEY-----\nMCowBQYDK2VwAyEAUnVectorDemoPublicKeyOfflinePlaceholder00=\n-----END PUBLIC KEY-----",
    fingerprintSha256:
      "sha256:9f84b2c1a40e71984d2a8b1f098c24735e9d40f3b6f7e0d2a1b4c8e7f1234567",
    certsSigned: 0,
    status: "ACTIVE",
    createdAt: new Date().toISOString(),
  },
  pepper: {
    algorithm: "HMAC-SHA256",
    version: "v1",
    mode: "server-side-enclave",
    status: "ACTIVE",
  },
  history: [],
};

const NODE_VERIFY_SNIPPET = `import fs from "node:fs";
import crypto from "node:crypto";

const bundle = JSON.parse(fs.readFileSync("unvector-receipt.json", "utf8"));
const payload = JSON.stringify({
  jobId: bundle.receipt.jobId,
  subjectHash: bundle.receipt.subjectHash,
  merkleRoot: bundle.receipt.merkleRoot,
  publicKeyId: bundle.receipt.publicKeyId,
  nodeCount: bundle.receipt.nodeCount,
  traceCount: bundle.receipt.traceCount,
  zeroPiiVerified: bundle.receipt.zeroPiiVerified,
  issuedAt: bundle.receipt.issuedAt,
});

const valid = crypto.verify(
  null,
  Buffer.from(payload, "utf8"),
  bundle.receipt.publicKeyPem,
  Buffer.from(bundle.receipt.signatureEd25519, "base64")
);
console.log("Ed25519 signature valid:", valid);`;

const OPENSSL_VERIFY_SNIPPET = `# 1. Save active Ed25519 public key as unvector-pub.pem
# 2. Extract canonical receipt JSON payload to payload.json and raw signature to sig.bin
openssl pkeyutl -verify -pubin -inkey unvector-pub.pem \\
  -rawin -in payload.json -sigfile sig.bin`;

export function SigningKeysPage({ counts, onRefreshCounts }: PageProps) {
  const [data, setData] = useState<SigningKeysResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [loading, setLoading] = useState(true);
  const [rotating, setRotating] = useState(false);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [snippetTab, setSnippetTab] = useState<"node" | "openssl">("node");

  const loadKeys = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getSigningKeys();
      setData(res);
      setOffline(false);
    } catch (err) {
      setOffline(true);
      setData({
        ...OFFLINE_FALLBACK,
        history: [OFFLINE_FALLBACK.active],
      });
      setError(
        err instanceof Error
          ? `${err.message} — showing reference layout until API server is running`
          : "API unavailable — showing reference layout"
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleCopy = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2000);
  };

  const handleRotateKey = async () => {
    setRotating(true);
    setError(null);
    try {
      const updated = await api.rotateSigningKey();
      setData(updated);
      setConfirmRotate(false);
      await onRefreshCounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to rotate signing key");
    } finally {
      setRotating(false);
    }
  };

  const activeKey = data?.active ?? OFFLINE_FALLBACK.active;
  const pepper = data?.pepper ?? OFFLINE_FALLBACK.pepper;
  const history = data?.history ?? [];

  return (
    <AppShell
      breadcrumb="Governance / Signing Keys"
      title="Cryptographic Signing Keys"
      counts={counts}
      rightAction={
        <button
          type="button"
          disabled={offline || rotating}
          onClick={() => setConfirmRotate((v) => !v)}
          className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-2 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] disabled:cursor-not-allowed disabled:opacity-50"
        >
          <RotateCw className="h-3.5 w-3.5" />
          <span>Rotate Key</span>
        </button>
      }
    >
      <div className="divide-y divide-[var(--uv-border)] border-b border-[var(--uv-border)] bg-[var(--uv-card)]">
        {error && (
          <div className="bg-[var(--uv-amber-tint)] px-5 py-2.5 text-[0.8125rem] text-[#92400E]">
            {error}
          </div>
        )}

        {confirmRotate && !offline && (
          <div className="flex flex-wrap items-center justify-between gap-3 bg-[var(--uv-amber-tint)] px-5 py-3.5">
            <div className="text-[0.8125rem] text-[#78350F]">
              <strong>Confirm Ed25519 Key Rotation:</strong> Previous public keys remain in the
              audit ledger to verify historical certificates, while new certificates will use the
              newly minted key version.
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setConfirmRotate(false)}
                disabled={rotating}
                className="inline-flex min-h-[34px] items-center rounded-[6px] border border-[#F59E0B] bg-white px-3 py-1 text-[0.75rem] font-medium text-[#92400E]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={rotating}
                onClick={handleRotateKey}
                className="inline-flex min-h-[34px] items-center rounded-[6px] bg-[var(--uv-brand)] px-3.5 py-1 text-[0.75rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
              >
                {rotating ? "Rotating..." : "Confirm Rotation"}
              </button>
            </div>
          </div>
        )}

        {/* Active Signing Key Brick */}
        <section className="divide-y divide-[var(--uv-border)] bg-[var(--uv-card)]">
          <div className="flex flex-wrap items-start justify-between gap-3 p-5">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-[8px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[var(--uv-ink)]">
                <KeyRound className="h-4.5 w-4.5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
                    Active Signing Key ({activeKey.version})
                  </h2>
                  <span className="inline-flex items-center gap-1 rounded-full border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2.5 py-0.5 text-[0.6875rem] font-semibold text-[var(--uv-emerald)]">
                    <span className="h-1.5 w-1.5 rounded-full bg-[var(--uv-emerald)]" />
                    Active
                  </span>
                </div>
                <p className="mt-0.5 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                  Key ID: {activeKey.keyId} · Algorithm: {activeKey.algorithm}
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled={loading}
              onClick={() => handleCopy("active-pem", activeKey.publicKeyPem)}
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3.5 py-1.5 text-[0.8125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
            >
              {copiedId === "active-pem" ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--uv-emerald)]" />
                  <span>Copied Public Key</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copy Public Key (PEM)</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 gap-px bg-[var(--uv-border)] sm:grid-cols-2 lg:grid-cols-4">
            <div className="bg-[var(--uv-subtle)] p-4">
              <p className="text-[0.75rem] text-[var(--uv-muted)]">Algorithm</p>
              <p className="mt-1 font-mono text-[0.875rem] font-semibold text-[var(--uv-ink)]">
                {activeKey.algorithm}
              </p>
            </div>
            <div className="bg-[var(--uv-subtle)] p-4">
              <p className="text-[0.75rem] text-[var(--uv-muted)]">Created Date</p>
              <p className="mt-1 font-mono text-[0.875rem] font-semibold text-[var(--uv-ink)]">
                {formatDateTime(activeKey.createdAt)}
              </p>
            </div>
            <div className="bg-[var(--uv-subtle)] p-4">
              <p className="text-[0.75rem] text-[var(--uv-muted)]">Certificates Signed</p>
              <p className="mt-1 font-mono text-[0.875rem] font-semibold text-[var(--uv-ink)]">
                {activeKey.certsSigned}
              </p>
            </div>
            <div className="bg-[var(--uv-subtle)] p-4">
              <p className="text-[0.75rem] text-[var(--uv-muted)]">SHA-256 Fingerprint</p>
              <button
                type="button"
                onClick={() => handleCopy("fingerprint", activeKey.fingerprintSha256)}
                title={activeKey.fingerprintSha256}
                className="mt-1 flex items-center gap-1.5 font-mono text-[0.8125rem] font-semibold text-[var(--uv-ink)] hover:underline"
              >
                <span>{shortHash(activeKey.fingerprintSha256, 15, 6)}</span>
                {copiedId === "fingerprint" ? (
                  <Check className="h-3 w-3 text-[var(--uv-emerald)]" />
                ) : (
                  <Copy className="h-3 w-3 text-[var(--uv-muted)]" />
                )}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-px bg-[var(--uv-border)] lg:grid-cols-12">
            <div className="bg-[var(--uv-card)] p-5 lg:col-span-7">
              <p className="mb-1.5 text-[0.75rem] font-semibold uppercase tracking-wide text-[var(--uv-muted)]">
                Ed25519 Public Key (PEM)
              </p>
              <pre className="overflow-x-auto rounded-[6px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-3.5 font-mono text-[0.75rem] leading-relaxed text-[var(--uv-ink)]">
                {activeKey.publicKeyPem}
              </pre>
            </div>

            <div className="flex flex-col justify-between bg-[var(--uv-emerald-tint)]/75 p-5 lg:col-span-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-[var(--uv-emerald)]" />
                    <h3 className="text-[0.875rem] font-semibold text-[var(--uv-ink)]">
                      Zero-PII Pepper Status
                    </h3>
                  </div>
                  <span className="rounded-full border border-[#A7F3D0] bg-white px-2 py-0.5 font-mono text-[0.6875rem] font-semibold text-[var(--uv-emerald)]">
                    {pepper.status}
                  </span>
                </div>
                <p className="mt-2 font-mono text-[0.75rem] text-[#065F46]">
                  {pepper.algorithm} · Server-Side Enclave · Rotation {pepper.version}
                </p>
              </div>
              <p className="mt-3 text-[0.75rem] leading-relaxed text-[#047857]">
                Secret pepper material never leaves server memory and is never serialized into
                audit logs or UI responses.
              </p>
            </div>
          </div>
        </section>

        {/* External Auditor Verification Brick */}
        <section className="grid grid-cols-1 gap-px bg-[var(--uv-border)] lg:grid-cols-12">
          <div className="flex flex-col justify-between gap-4 bg-[var(--uv-card)] p-5 lg:col-span-5">
            <div>
              <div className="flex items-center gap-2.5">
                <Terminal className="h-4 w-4 text-[var(--uv-ink-soft)]" />
                <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
                  External Auditor Offline Verification
                </h2>
              </div>
              <p className="mt-1.5 text-[0.8125rem] leading-relaxed text-[var(--uv-muted)]">
                Verify any exported JSON receipt or certificate root digest completely offline
                without UnVector server access.
              </p>

              <ul className="mt-4 space-y-1.5 text-[0.75rem] text-[var(--uv-ink-soft)]">
                <li>1. Download a receipt JSON or certified PDF from any completed job.</li>
                <li>2. Re-serialize the canonical metadata payload with Ed25519 public key PEM.</li>
                <li>3. Run the verification script locally to prove zero tampering.</li>
              </ul>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <div className="inline-flex rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-0.5">
                <button
                  type="button"
                  onClick={() => setSnippetTab("node")}
                  className={[
                    "rounded-[5px] px-3 py-1 text-[0.75rem] font-medium",
                    snippetTab === "node"
                      ? "bg-[var(--uv-card)] text-[var(--uv-ink)] shadow-xs"
                      : "text-[var(--uv-muted)] hover:text-[var(--uv-ink)]",
                  ].join(" ")}
                >
                  Node.js
                </button>
                <button
                  type="button"
                  onClick={() => setSnippetTab("openssl")}
                  className={[
                    "rounded-[5px] px-3 py-1 text-[0.75rem] font-medium",
                    snippetTab === "openssl"
                      ? "bg-[var(--uv-card)] text-[var(--uv-ink)] shadow-xs"
                      : "text-[var(--uv-muted)] hover:text-[var(--uv-ink)]",
                  ].join(" ")}
                >
                  OpenSSL CLI
                </button>
              </div>

              <button
                type="button"
                onClick={() =>
                  handleCopy(
                    "verify-snippet",
                    snippetTab === "node" ? NODE_VERIFY_SNIPPET : OPENSSL_VERIFY_SNIPPET
                  )
                }
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-[7px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-3 py-1 text-[0.75rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
              >
                {copiedId === "verify-snippet" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-[var(--uv-emerald)]" />
                    <span>Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    <span>Copy Snippet</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="bg-[var(--uv-subtle)] p-5 lg:col-span-7">
            <TerminalBlock
              title={snippetTab === "node" ? "verify-receipt.mjs" : "verify-receipt.sh"}
            >
              {snippetTab === "node" ? NODE_VERIFY_SNIPPET : OPENSSL_VERIFY_SNIPPET}
            </TerminalBlock>
          </div>
        </section>

        {/* Key History Brick */}
        <section className="overflow-hidden bg-[var(--uv-card)]">
          <div className="border-b border-[var(--uv-border)] px-5 py-3.5">
            <h2 className="text-[0.9375rem] font-semibold text-[var(--uv-ink)]">
              Signing Key History
            </h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] border-collapse text-center">
              <thead>
                <tr className="border-b border-[var(--uv-border)] bg-[var(--uv-subtle)] text-[0.6875rem] font-semibold uppercase tracking-[0.05em] text-[var(--uv-muted)]">
                  <th className="px-5 py-3">Version</th>
                  <th className="px-4 py-3">Key ID</th>
                  <th className="px-4 py-3">SHA-256 Fingerprint</th>
                  <th className="px-4 py-3">Created</th>
                  <th className="px-4 py-3">Certificates Signed</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="w-[14%] px-4 py-3 text-center">Public Key</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--uv-border)] text-[0.8125rem]">
                {history.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-5 py-6 text-center text-[var(--uv-muted)]">
                      {loading ? "Loading signing key history..." : "No key records found."}
                    </td>
                  </tr>
                ) : (
                  history.map((item: PublicSigningKeyInfo) => (
                    <tr key={`${item.version}-${item.keyId}`} className="hover:bg-[var(--uv-subtle)]/60">
                      <td className="px-5 py-3.5 font-mono font-semibold text-[var(--uv-ink)]">
                        {item.version}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[0.75rem] text-[var(--uv-ink-soft)]">
                        {item.keyId}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                        {shortHash(item.fingerprintSha256, 15, 6)}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[0.75rem] text-[var(--uv-muted)]">
                        {formatDateTime(item.createdAt)}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-[var(--uv-ink)]">
                        {item.certsSigned}
                      </td>
                      <td className="px-4 py-3.5">
                        {item.status === "ACTIVE" ? (
                          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-2.5 py-0.5 text-[0.75rem] font-medium text-[var(--uv-emerald)]">
                            <span className="h-1.5 w-1.5 rounded-full bg-[var(--uv-emerald)]" />
                            Active
                          </span>
                        ) : (
                          <span className="inline-flex items-center rounded-full border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2.5 py-0.5 text-[0.75rem] font-medium text-[var(--uv-muted)]">
                            Retired
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3.5 text-center">
                        <button
                          type="button"
                          onClick={() => handleCopy(item.version, item.publicKeyPem)}
                          className="inline-flex min-h-[32px] items-center justify-center gap-1 rounded-[6px] border border-[var(--uv-border-strong)] bg-[var(--uv-card)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)]"
                        >
                          {copiedId === item.version ? (
                            <>
                              <Check className="h-3 w-3 text-[var(--uv-emerald)]" />
                              <span>Copied</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              <span>Copy PEM</span>
                            </>
                          )}
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
