import { useCallback, useEffect, useState } from "react";
import type {
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRecord,
  WorkspaceRole,
} from "@unvector/shared";
import { Check, Copy, Trash2, UserPlus, X } from "lucide-react";
import { api } from "../lib/api";
import { useAuth } from "../lib/auth";

interface TeamModalProps {
  open: boolean;
  onClose: () => void;
}

const ROLE_OPTIONS: WorkspaceRole[] = ["OWNER", "ADMIN", "DPO", "AUDITOR"];

export function TeamModal({ open, onClose }: TeamModalProps) {
  const { user, refreshWorkspace } = useAuth();
  const [workspace, setWorkspace] = useState<WorkspaceRecord | null>(null);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invites, setInvites] = useState<WorkspaceInvite[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>("DPO");
  const [allowedDomain, setAllowedDomain] = useState("");
  const [latestInviteUrl, setLatestInviteUrl] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const canManage = user?.role === "OWNER" || user?.role === "ADMIN";

  const loadWorkspace = useCallback(async () => {
    setError(null);
    try {
      const res = await api.getMyWorkspace();
      setWorkspace(res.workspace);
      setMembers(res.members);
      setInvites(res.invites);
      setAllowedDomain(res.workspace.allowedDomain ?? "");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load team.");
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadWorkspace();
    }
  }, [open, loadWorkspace]);

  if (!open) return null;

  const copyText = async (key: string, text: string) => {
    await navigator.clipboard.writeText(text);
    setCopiedId(key);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    const email = inviteEmail.trim();
    if (!email) return;
    setSaving(true);
    setError(null);
    try {
      const res = await api.createWorkspaceInvite(email, inviteRole);
      const url = `${window.location.origin}${res.invitePath}`;
      setLatestInviteUrl(url);
      setInvites((prev) => [res.invite, ...prev]);
      setInviteEmail("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create invite.");
    } finally {
      setSaving(false);
    }
  };

  const handleRevokeInvite = async (id: string) => {
    setInvites((prev) => prev.filter((i) => i.id !== id));
    try {
      await api.revokeWorkspaceInvite(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to revoke invite.");
    }
  };

  const handleRoleChange = async (userId: string, role: WorkspaceRole) => {
    setError(null);
    try {
      const res = await api.updateWorkspaceMemberRole(userId, role);
      setMembers((prev) =>
        prev.map((m) => (m.userId === userId ? res.member : m))
      );
      await refreshWorkspace();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update role.");
    }
  };

  const handleRemoveMember = async (userId: string) => {
    setError(null);
    try {
      await api.removeWorkspaceMember(userId);
      setMembers((prev) => prev.filter((m) => m.userId !== userId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to remove member.");
    }
  };

  const handleSaveDomain = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await api.updateWorkspaceSettings({
        allowedDomain: allowedDomain.trim() || null,
      });
      setWorkspace(res.workspace);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save domain.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0B0F17]/35 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Workspace team and invites"
    >
      <div className="flex max-h-[88dvh] w-full max-w-[680px] flex-col overflow-hidden rounded-[12px] border border-[var(--uv-border)] bg-[var(--uv-card)] shadow-xl">
        <div className="flex items-center justify-between border-b border-[var(--uv-border)] px-6 py-4">
          <div>
            <h2 className="text-[1rem] font-semibold text-[var(--uv-ink)]">
              {workspace?.name ?? user?.workspaceName ?? "Workspace"} · Team &amp; Access
            </h2>
            <p className="mt-0.5 text-[0.78125rem] text-[var(--uv-muted)]">
              Signed in as {user?.email} ({user?.role ?? "DPO"})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close team modal"
            className="inline-flex h-8 w-8 items-center justify-center rounded-[7px] border border-[var(--uv-border)] text-[var(--uv-muted)] hover:bg-[var(--uv-subtle)] hover:text-[var(--uv-ink)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {error && (
            <div className="rounded-[8px] border border-[#FECACA] bg-[var(--uv-red-tint)] px-3.5 py-2 text-[0.78125rem] font-medium text-[#B91C1C]">
              {error}
            </div>
          )}

          {canManage && (
            <section className="rounded-[10px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] p-4">
              <h3 className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                Invite teammate
              </h3>
              <form onSubmit={handleInvite} className="mt-2.5 flex flex-wrap gap-2">
                <input
                  type="email"
                  required
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@company.com"
                  className="h-[36px] min-w-[200px] flex-1 rounded-[7px] border border-[var(--uv-border)] bg-white px-3 text-[0.8125rem] text-[var(--uv-ink)]"
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                  className="h-[36px] rounded-[7px] border border-[var(--uv-border)] bg-white px-2.5 text-[0.8125rem] text-[var(--uv-ink)]"
                >
                  {ROLE_OPTIONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-[36px] items-center gap-1.5 rounded-[7px] bg-[var(--uv-brand)] px-3.5 text-[0.78125rem] font-medium text-white hover:bg-[#1E2430] disabled:opacity-50"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  <span>Create invite</span>
                </button>
              </form>

              {latestInviteUrl && (
                <div className="mt-3 flex items-center justify-between gap-2 rounded-[7px] border border-[#A7F3D0] bg-[var(--uv-emerald-tint)] px-3 py-2 text-[0.75rem] text-[#067647]">
                  <span className="truncate font-mono">{latestInviteUrl}</span>
                  <button
                    type="button"
                    onClick={() => copyText("latest", latestInviteUrl)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-[5px] border border-[#A7F3D0] bg-white px-2 py-1 text-[0.71875rem] font-medium text-[#067647]"
                  >
                    {copiedId === "latest" ? (
                      <>
                        <Check className="h-3 w-3" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copy link</span>
                      </>
                    )}
                  </button>
                </div>
              )}
            </section>
          )}

          {/* Members */}
          <section className="overflow-hidden rounded-[10px] border border-[var(--uv-border)]">
            <div className="border-b border-[var(--uv-border)] bg-[var(--uv-card)] px-4 py-2.5">
              <h3 className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                Members ({members.length})
              </h3>
            </div>
            <div className="divide-y divide-[var(--uv-border)]">
              {members.map((m) => (
                <div
                  key={m.userId}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-[0.8125rem]"
                >
                  <div className="min-w-0">
                    <p className="font-medium text-[var(--uv-ink)]">{m.fullName}</p>
                    <p className="truncate font-mono text-[0.75rem] text-[var(--uv-muted)]">
                      {m.email}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManage ? (
                      <select
                        value={m.role}
                        onChange={(e) =>
                          handleRoleChange(m.userId, e.target.value as WorkspaceRole)
                        }
                        className="h-[30px] rounded-[6px] border border-[var(--uv-border)] bg-white px-2 font-mono text-[0.75rem] text-[var(--uv-ink)]"
                      >
                        {ROLE_OPTIONS.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <span className="rounded-[5px] border border-[var(--uv-border)] bg-[var(--uv-subtle)] px-2 py-0.5 font-mono text-[0.71875rem] text-[var(--uv-ink-soft)]">
                        {m.role}
                      </span>
                    )}
                    {canManage && m.userId !== user?.id && (
                      <button
                        type="button"
                        onClick={() => handleRemoveMember(m.userId)}
                        aria-label={`Remove ${m.email}`}
                        className="inline-flex h-[30px] w-[30px] items-center justify-center rounded-[6px] border border-[var(--uv-border)] text-[var(--uv-muted)] hover:bg-[var(--uv-red-tint)] hover:text-[#B91C1C]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Pending Invites */}
          {canManage && invites.length > 0 && (
            <section className="overflow-hidden rounded-[10px] border border-[var(--uv-border)]">
              <div className="border-b border-[var(--uv-border)] bg-[var(--uv-card)] px-4 py-2.5">
                <h3 className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                  Pending invites ({invites.length})
                </h3>
              </div>
              <div className="divide-y divide-[var(--uv-border)]">
                {invites.map((inv) => {
                  const link = `${window.location.origin}/signup?invite=${inv.token}`;
                  return (
                    <div
                      key={inv.id}
                      className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[0.78125rem]"
                    >
                      <div className="min-w-0">
                        <span className="font-mono text-[var(--uv-ink)]">{inv.email}</span>
                        <span className="ml-2 rounded-[4px] bg-[var(--uv-blue-tint)] px-1.5 py-0.5 font-mono text-[0.6875rem] text-[#1D4ED8]">
                          {inv.role}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => copyText(inv.id, link)}
                          className="rounded-[6px] border border-[var(--uv-border)] px-2.5 py-1 text-[0.71875rem] font-medium text-[var(--uv-ink-soft)] hover:bg-[var(--uv-subtle)]"
                        >
                          {copiedId === inv.id ? "Copied" : "Copy link"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleRevokeInvite(inv.id)}
                          className="rounded-[6px] border border-[var(--uv-border)] px-2.5 py-1 text-[0.71875rem] font-medium text-[#B91C1C] hover:bg-[var(--uv-red-tint)]"
                        >
                          Revoke
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Domain Auto-Join */}
          {canManage && (
            <section className="rounded-[10px] border border-[var(--uv-border)] p-4">
              <h3 className="text-[0.8125rem] font-semibold text-[var(--uv-ink)]">
                Domain auto-join
              </h3>
              <p className="mt-0.5 text-[0.75rem] text-[var(--uv-muted)]">
                Allow teammates signing in via Google or Enterprise SSO with this email domain to join automatically.
              </p>
              <form onSubmit={handleSaveDomain} className="mt-2.5 flex gap-2">
                <input
                  type="text"
                  value={allowedDomain}
                  onChange={(e) => setAllowedDomain(e.target.value)}
                  placeholder="acmecorp.com"
                  className="h-[36px] flex-1 rounded-[7px] border border-[var(--uv-border)] bg-white px-3 font-mono text-[0.8125rem] text-[var(--uv-ink)]"
                />
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-[36px] items-center rounded-[7px] border border-[var(--uv-border)] bg-[var(--uv-card)] px-3.5 text-[0.78125rem] font-medium text-[var(--uv-ink)] hover:bg-[var(--uv-subtle)] disabled:opacity-50"
                >
                  Save domain
                </button>
              </form>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
