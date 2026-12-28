import crypto from "node:crypto";
import type {
  WorkspaceInvite,
  WorkspaceMember,
  WorkspaceRecord,
  WorkspaceRole,
} from "@unvector/shared";
import { getPool } from "../db/pool.js";
import { DEFAULT_WORKSPACE_ID } from "../integrations/registry.js";

export interface WorkspaceMembershipResult {
  workspace: WorkspaceRecord;
  member: WorkspaceMember;
}

export interface WorkspaceStore {
  getWorkspaceById(workspaceId: string): Promise<WorkspaceRecord | null>;
  findWorkspaceForUser(
    userId: string,
    email?: string,
    fullName?: string
  ): Promise<WorkspaceMembershipResult | null>;
  bootstrapWorkspace(input: {
    userId: string;
    email: string;
    fullName: string;
    workspaceName?: string;
    inviteToken?: string;
  }): Promise<WorkspaceMembershipResult>;
  listMembers(workspaceId: string): Promise<WorkspaceMember[]>;
  updateMemberRole(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole
  ): Promise<WorkspaceMember | null>;
  removeMember(workspaceId: string, userId: string): Promise<boolean>;
  listInvites(workspaceId: string): Promise<WorkspaceInvite[]>;
  getInviteByToken(
    token: string
  ): Promise<{ invite: WorkspaceInvite; workspaceName: string } | null>;
  createInvite(input: {
    workspaceId: string;
    email: string;
    role: WorkspaceRole;
    invitedByEmail: string;
  }): Promise<WorkspaceInvite>;
  revokeInvite(workspaceId: string, inviteId: string): Promise<boolean>;
  updateWorkspaceSettings(
    workspaceId: string,
    patch: { name?: string; allowedDomain?: string | null }
  ): Promise<WorkspaceRecord | null>;
}

function slugify(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return `${base || "workspace"}-${crypto.randomBytes(3).toString("hex")}`;
}

function extractDomain(email?: string): string | null {
  if (!email || !email.includes("@")) return null;
  return email.split("@")[1]?.trim().toLowerCase() || null;
}

export class InMemoryWorkspaceStore implements WorkspaceStore {
  private workspaces = new Map<string, WorkspaceRecord>();
  private members = new Map<string, WorkspaceMember[]>();
  private invites = new Map<string, WorkspaceInvite>();

  constructor() {
    const now = new Date().toISOString();
    this.workspaces.set(DEFAULT_WORKSPACE_ID, {
      id: DEFAULT_WORKSPACE_ID,
      name: "Acme Corp.",
      slug: "acme-corp",
      allowedDomain: null,
      createdAt: now,
    });
    this.members.set(DEFAULT_WORKSPACE_ID, [
      {
        workspaceId: DEFAULT_WORKSPACE_ID,
        userId: "usr-founder-demo",
        email: "dpo@acmecorp.com",
        fullName: "Alex Rivera",
        role: "OWNER",
        joinedAt: now,
      },
    ]);
  }

  async getWorkspaceById(workspaceId: string): Promise<WorkspaceRecord | null> {
    return this.workspaces.get(workspaceId) ?? null;
  }

  async findWorkspaceForUser(
    userId: string,
    email?: string,
    fullName?: string
  ): Promise<WorkspaceMembershipResult | null> {
    for (const [workspaceId, list] of this.members.entries()) {
      const hit = list.find(
        (m) =>
          m.userId === userId ||
          (email && m.email.toLowerCase() === email.toLowerCase())
      );
      if (hit) {
        const workspace = this.workspaces.get(workspaceId);
        if (workspace) return { workspace, member: hit };
      }
    }

    const domain = extractDomain(email);
    if (domain && email) {
      for (const workspace of this.workspaces.values()) {
        if (workspace.allowedDomain?.toLowerCase() === domain) {
          const member: WorkspaceMember = {
            workspaceId: workspace.id,
            userId,
            email: email.toLowerCase(),
            fullName: fullName?.trim() || email.split("@")[0] || "Team Member",
            role: "DPO",
            joinedAt: new Date().toISOString(),
          };
          const list = this.members.get(workspace.id) ?? [];
          list.push(member);
          this.members.set(workspace.id, list);
          return { workspace, member };
        }
      }
    }

    return null;
  }

  async bootstrapWorkspace(input: {
    userId: string;
    email: string;
    fullName: string;
    workspaceName?: string;
    inviteToken?: string;
  }): Promise<WorkspaceMembershipResult> {
    if (input.inviteToken) {
      const found = await this.getInviteByToken(input.inviteToken);
      if (!found) {
        throw new Error("Invite link is invalid or expired.");
      }
      const workspace = this.workspaces.get(found.invite.workspaceId);
      if (!workspace) {
        throw new Error("Workspace not found for invite.");
      }
      const list = this.members.get(workspace.id) ?? [];
      const existing = list.find((m) => m.userId === input.userId);
      const member: WorkspaceMember = existing ?? {
        workspaceId: workspace.id,
        userId: input.userId,
        email: input.email.toLowerCase(),
        fullName: input.fullName,
        role: found.invite.role,
        joinedAt: new Date().toISOString(),
      };
      if (!existing) {
        list.push(member);
        this.members.set(workspace.id, list);
      }
      found.invite.acceptedAt = new Date().toISOString();
      return { workspace, member };
    }

    const existing = await this.findWorkspaceForUser(
      input.userId,
      input.email,
      input.fullName
    );
    if (existing) return existing;

    const now = new Date().toISOString();
    const id = crypto.randomUUID();
    const name = input.workspaceName?.trim() || "Acme Corp.";
    const workspace: WorkspaceRecord = {
      id,
      name,
      slug: slugify(name),
      allowedDomain: null,
      createdAt: now,
    };
    const member: WorkspaceMember = {
      workspaceId: id,
      userId: input.userId,
      email: input.email.toLowerCase(),
      fullName: input.fullName,
      role: "OWNER",
      joinedAt: now,
    };
    this.workspaces.set(id, workspace);
    this.members.set(id, [member]);
    return { workspace, member };
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    return [...(this.members.get(workspaceId) ?? [])];
  }

  async updateMemberRole(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole
  ): Promise<WorkspaceMember | null> {
    const list = this.members.get(workspaceId) ?? [];
    const member = list.find((m) => m.userId === userId);
    if (!member) return null;
    member.role = role;
    return { ...member };
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    const list = this.members.get(workspaceId) ?? [];
    const next = list.filter((m) => m.userId !== userId);
    if (next.length === list.length) return false;
    this.members.set(workspaceId, next);
    return true;
  }

  async listInvites(workspaceId: string): Promise<WorkspaceInvite[]> {
    return [...this.invites.values()].filter(
      (i) => i.workspaceId === workspaceId && !i.acceptedAt
    );
  }

  async getInviteByToken(
    token: string
  ): Promise<{ invite: WorkspaceInvite; workspaceName: string } | null> {
    const invite = [...this.invites.values()].find((i) => i.token === token);
    if (!invite || invite.acceptedAt) return null;
    if (new Date(invite.expiresAt).getTime() <= Date.now()) return null;
    const workspace = this.workspaces.get(invite.workspaceId);
    if (!workspace) return null;
    return { invite, workspaceName: workspace.name };
  }

  async createInvite(input: {
    workspaceId: string;
    email: string;
    role: WorkspaceRole;
    invitedByEmail: string;
  }): Promise<WorkspaceInvite> {
    const now = Date.now();
    const invite: WorkspaceInvite = {
      id: crypto.randomUUID(),
      workspaceId: input.workspaceId,
      email: input.email.toLowerCase(),
      role: input.role,
      token: `inv_${crypto.randomBytes(16).toString("hex")}`,
      invitedByEmail: input.invitedByEmail.toLowerCase(),
      expiresAt: new Date(now + 7 * 86_400_000).toISOString(),
      acceptedAt: null,
      createdAt: new Date(now).toISOString(),
    };
    this.invites.set(invite.id, invite);
    return invite;
  }

  async revokeInvite(workspaceId: string, inviteId: string): Promise<boolean> {
    const invite = this.invites.get(inviteId);
    if (!invite || invite.workspaceId !== workspaceId) return false;
    return this.invites.delete(inviteId);
  }

  async updateWorkspaceSettings(
    workspaceId: string,
    patch: { name?: string; allowedDomain?: string | null }
  ): Promise<WorkspaceRecord | null> {
    const ws = this.workspaces.get(workspaceId);
    if (!ws) return null;
    if (patch.name !== undefined) ws.name = patch.name;
    if (patch.allowedDomain !== undefined) {
      ws.allowedDomain = patch.allowedDomain?.trim().toLowerCase() || null;
    }
    return { ...ws };
  }
}

export class PostgresWorkspaceStore implements WorkspaceStore {
  private mapWorkspace(row: Record<string, unknown>): WorkspaceRecord {
    return {
      id: String(row.id),
      name: String(row.name),
      slug: String(row.slug),
      allowedDomain: row.allowed_domain ? String(row.allowed_domain) : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
    };
  }

  private mapMember(row: Record<string, unknown>): WorkspaceMember {
    return {
      workspaceId: String(row.workspace_id),
      userId: String(row.user_id),
      email: String(row.email),
      fullName: String(row.full_name),
      role: String(row.role) as WorkspaceRole,
      joinedAt: new Date(String(row.joined_at)).toISOString(),
    };
  }

  private mapInvite(row: Record<string, unknown>): WorkspaceInvite {
    return {
      id: String(row.id),
      workspaceId: String(row.workspace_id),
      email: String(row.email),
      role: String(row.role) as WorkspaceRole,
      token: String(row.token),
      invitedByEmail: String(row.invited_by_email),
      expiresAt: new Date(String(row.expires_at)).toISOString(),
      acceptedAt: row.accepted_at ? new Date(String(row.accepted_at)).toISOString() : null,
      createdAt: new Date(String(row.created_at)).toISOString(),
    };
  }

  async getWorkspaceById(workspaceId: string): Promise<WorkspaceRecord | null> {
    const pool = getPool();
    const res = await pool.query(`SELECT * FROM workspaces WHERE id = $1`, [workspaceId]);
    return res.rows[0] ? this.mapWorkspace(res.rows[0]) : null;
  }

  async findWorkspaceForUser(
    userId: string,
    email?: string,
    fullName?: string
  ): Promise<WorkspaceMembershipResult | null> {
    const pool = getPool();
    const existing = await pool.query(
      `SELECT m.*, w.id AS w_id, w.name AS w_name, w.slug AS w_slug,
              w.allowed_domain AS w_allowed_domain, w.created_at AS w_created_at
         FROM workspace_members m
         JOIN workspaces w ON w.id = m.workspace_id
        WHERE m.user_id = $1 OR ($2::text IS NOT NULL AND LOWER(m.email) = LOWER($2))
        ORDER BY m.joined_at ASC
        LIMIT 1`,
      [userId, email ?? null]
    );
    if (existing.rows[0]) {
      const r = existing.rows[0];
      return {
        workspace: {
          id: String(r.w_id),
          name: String(r.w_name),
          slug: String(r.w_slug),
          allowedDomain: r.w_allowed_domain ? String(r.w_allowed_domain) : null,
          createdAt: new Date(String(r.w_created_at)).toISOString(),
        },
        member: this.mapMember(r),
      };
    }

    const domain = extractDomain(email);
    if (domain && email) {
      const domRes = await pool.query(
        `SELECT * FROM workspaces WHERE LOWER(allowed_domain) = LOWER($1) LIMIT 1`,
        [domain]
      );
      if (domRes.rows[0]) {
        const workspace = this.mapWorkspace(domRes.rows[0]);
        const ins = await pool.query(
          `INSERT INTO workspace_members (workspace_id, user_id, email, full_name, role)
           VALUES ($1, $2, $3, $4, 'DPO')
           ON CONFLICT (workspace_id, user_id) DO UPDATE SET email = EXCLUDED.email
           RETURNING *`,
          [workspace.id, userId, email.toLowerCase(), fullName?.trim() || email.split("@")[0]]
        );
        return { workspace, member: this.mapMember(ins.rows[0]) };
      }
    }

    return null;
  }

  async bootstrapWorkspace(input: {
    userId: string;
    email: string;
    fullName: string;
    workspaceName?: string;
    inviteToken?: string;
  }): Promise<WorkspaceMembershipResult> {
    const pool = getPool();
    if (input.inviteToken) {
      const found = await this.getInviteByToken(input.inviteToken);
      if (!found) {
        throw new Error("Invite link is invalid or expired.");
      }
      const workspace = await this.getWorkspaceById(found.invite.workspaceId);
      if (!workspace) {
        throw new Error("Workspace not found for invite.");
      }
      const memRes = await pool.query(
        `INSERT INTO workspace_members (workspace_id, user_id, email, full_name, role)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role
         RETURNING *`,
        [workspace.id, input.userId, input.email.toLowerCase(), input.fullName, found.invite.role]
      );
      await pool.query(
        `UPDATE workspace_invites SET accepted_at = NOW() WHERE id = $1`,
        [found.invite.id]
      );
      return { workspace, member: this.mapMember(memRes.rows[0]) };
    }

    const existing = await this.findWorkspaceForUser(
      input.userId,
      input.email,
      input.fullName
    );
    if (existing) return existing;

    const id = crypto.randomUUID();
    const name = input.workspaceName?.trim() || "Acme Corp.";
    const wsRes = await pool.query(
      `INSERT INTO workspaces (id, name, slug) VALUES ($1, $2, $3) RETURNING *`,
      [id, name, slugify(name)]
    );
    const memRes = await pool.query(
      `INSERT INTO workspace_members (workspace_id, user_id, email, full_name, role)
       VALUES ($1, $2, $3, $4, 'OWNER') RETURNING *`,
      [id, input.userId, input.email.toLowerCase(), input.fullName]
    );
    return {
      workspace: this.mapWorkspace(wsRes.rows[0]),
      member: this.mapMember(memRes.rows[0]),
    };
  }

  async listMembers(workspaceId: string): Promise<WorkspaceMember[]> {
    const pool = getPool();
    const res = await pool.query(
      `SELECT * FROM workspace_members WHERE workspace_id = $1 ORDER BY joined_at ASC`,
      [workspaceId]
    );
    return res.rows.map((r) => this.mapMember(r));
  }

  async updateMemberRole(
    workspaceId: string,
    userId: string,
    role: WorkspaceRole
  ): Promise<WorkspaceMember | null> {
    const pool = getPool();
    const res = await pool.query(
      `UPDATE workspace_members SET role = $3
        WHERE workspace_id = $1 AND user_id = $2
        RETURNING *`,
      [workspaceId, userId, role]
    );
    return res.rows[0] ? this.mapMember(res.rows[0]) : null;
  }

  async removeMember(workspaceId: string, userId: string): Promise<boolean> {
    const pool = getPool();
    const res = await pool.query(
      `DELETE FROM workspace_members WHERE workspace_id = $1 AND user_id = $2`,
      [workspaceId, userId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async listInvites(workspaceId: string): Promise<WorkspaceInvite[]> {
    const pool = getPool();
    const res = await pool.query(
      `SELECT * FROM workspace_invites
        WHERE workspace_id = $1 AND accepted_at IS NULL
        ORDER BY created_at DESC`,
      [workspaceId]
    );
    return res.rows.map((r) => this.mapInvite(r));
  }

  async getInviteByToken(
    token: string
  ): Promise<{ invite: WorkspaceInvite; workspaceName: string } | null> {
    const pool = getPool();
    const res = await pool.query(
      `SELECT i.*, w.name AS workspace_name
         FROM workspace_invites i
         JOIN workspaces w ON w.id = i.workspace_id
        WHERE i.token = $1 AND i.accepted_at IS NULL AND i.expires_at > NOW()
        LIMIT 1`,
      [token]
    );
    if (!res.rows[0]) return null;
    return {
      invite: this.mapInvite(res.rows[0]),
      workspaceName: String(res.rows[0].workspace_name),
    };
  }

  async createInvite(input: {
    workspaceId: string;
    email: string;
    role: WorkspaceRole;
    invitedByEmail: string;
  }): Promise<WorkspaceInvite> {
    const pool = getPool();
    const id = crypto.randomUUID();
    const token = `inv_${crypto.randomBytes(16).toString("hex")}`;
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    const res = await pool.query(
      `INSERT INTO workspace_invites
         (id, workspace_id, email, role, token, invited_by_email, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING *`,
      [
        id,
        input.workspaceId,
        input.email.toLowerCase(),
        input.role,
        token,
        input.invitedByEmail.toLowerCase(),
        expiresAt,
      ]
    );
    return this.mapInvite(res.rows[0]);
  }

  async revokeInvite(workspaceId: string, inviteId: string): Promise<boolean> {
    const pool = getPool();
    const res = await pool.query(
      `DELETE FROM workspace_invites WHERE id = $1 AND workspace_id = $2`,
      [inviteId, workspaceId]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async updateWorkspaceSettings(
    workspaceId: string,
    patch: { name?: string; allowedDomain?: string | null }
  ): Promise<WorkspaceRecord | null> {
    const pool = getPool();
    const existing = await this.getWorkspaceById(workspaceId);
    if (!existing) return null;
    const nextName = patch.name ?? existing.name;
    const nextDomain =
      patch.allowedDomain !== undefined
        ? patch.allowedDomain?.trim().toLowerCase() || null
        : existing.allowedDomain;
    const res = await pool.query(
      `UPDATE workspaces SET name = $2, allowed_domain = $3 WHERE id = $1 RETURNING *`,
      [workspaceId, nextName, nextDomain]
    );
    return res.rows[0] ? this.mapWorkspace(res.rows[0]) : null;
  }
}
