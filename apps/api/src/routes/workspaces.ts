import {
  BootstrapWorkspaceSchema,
  CreateWorkspaceInviteSchema,
  UpdateMemberRoleSchema,
  UpdateWorkspaceSchema,
  type WorkspaceRole,
} from "@unvector/shared";
import { Router, type Request, type Response } from "express";
import type { WorkspaceStore } from "../engine/workspace-store.js";
import {
  cacheGetOrSet,
  cacheInvalidatePrefix,
} from "../lib/cache.js";
import {
  requireConsoleAuth,
  type ConsoleAuthedRequest,
} from "../lib/console-auth.js";

function resolveActor(req: Request): {
  userId: string;
  email: string;
  fullName: string;
} {
  const authed = (req as ConsoleAuthedRequest).consoleUser;
  const userId =
    authed?.sub ||
    req.header("x-unvector-user-id")?.trim() ||
    "usr-founder-demo";
  const email =
    authed?.email ||
    req.header("x-unvector-user-email")?.trim() ||
    "dpo@acmecorp.com";
  const fullName =
    req.header("x-unvector-user-name")?.trim() ||
    email.split("@")[0] ||
    "Alex Rivera";
  return { userId, email, fullName };
}

function canManageWorkspace(role: WorkspaceRole): boolean {
  return role === "OWNER" || role === "ADMIN";
}

export function createWorkspacesRouter(store: WorkspaceStore): Router {
  const router = Router();

  // Public invite preview for /signup?invite=<token>
  router.get("/invites/:token", async (req: Request, res: Response) => {
    const found = await store.getInviteByToken(String(req.params.token));
    if (!found) {
      res.status(404).json({
        error: "INVITE_NOT_FOUND",
        message: "Invite link is invalid or has expired.",
      });
      return;
    }
    res.json({
      workspaceName: found.workspaceName,
      email: found.invite.email,
      role: found.invite.role,
      expiresAt: found.invite.expiresAt,
    });
  });

  // Authenticated workspace endpoints
  router.get("/me", requireConsoleAuth, async (req: Request, res: Response) => {
    const actor = resolveActor(req);
    const payload = await cacheGetOrSet(
      `workspace:me:${actor.userId}`,
      30,
      async () => {
        const membership = await store.findWorkspaceForUser(
          actor.userId,
          actor.email,
          actor.fullName
        );
        if (!membership) return null;
        const [members, invites] = await Promise.all([
          store.listMembers(membership.workspace.id),
          canManageWorkspace(membership.member.role)
            ? store.listInvites(membership.workspace.id)
            : Promise.resolve([]),
        ]);
        return {
          workspace: membership.workspace,
          member: membership.member,
          members,
          invites,
        };
      }
    );
    if (!payload) {
      res.status(404).json({
        error: "NO_WORKSPACE",
        message: "No workspace found for this account.",
      });
      return;
    }
    res.json(payload);
  });

  router.post(
    "/bootstrap",
    requireConsoleAuth,
    async (req: Request, res: Response) => {
      const actor = resolveActor(req);
      const body = BootstrapWorkspaceSchema.parse(req.body ?? {});
      try {
        const result = await store.bootstrapWorkspace({
          userId: actor.userId,
          email: body.email ?? actor.email,
          fullName: body.fullName ?? actor.fullName,
          workspaceName: body.workspaceName,
          inviteToken: body.inviteToken,
        });
        const [members, invites] = await Promise.all([
          store.listMembers(result.workspace.id),
          canManageWorkspace(result.member.role)
            ? store.listInvites(result.workspace.id)
            : Promise.resolve([]),
        ]);
        await cacheInvalidatePrefix("workspace:me:");
        res.status(201).json({
          workspace: result.workspace,
          member: result.member,
          members,
          invites,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to bootstrap workspace";
        res.status(400).json({ error: "BOOTSTRAP_FAILED", message });
      }
    }
  );

  router.patch(
    "/me",
    requireConsoleAuth,
    async (req: Request, res: Response) => {
      const actor = resolveActor(req);
      const membership = await store.findWorkspaceForUser(
        actor.userId,
        actor.email,
        actor.fullName
      );
      if (!membership) {
        res.status(404).json({ error: "NO_WORKSPACE" });
        return;
      }
      if (!canManageWorkspace(membership.member.role)) {
        res.status(403).json({
          error: "FORBIDDEN",
          message: "Only workspace owners or admins can update workspace settings.",
        });
        return;
      }
      const patch = UpdateWorkspaceSchema.parse(req.body);
      const updated = await store.updateWorkspaceSettings(
        membership.workspace.id,
        patch
      );
      await cacheInvalidatePrefix("workspace:me:");
      res.json({ workspace: updated });
    }
  );

  router.post(
    "/invites",
    requireConsoleAuth,
    async (req: Request, res: Response) => {
      const actor = resolveActor(req);
      const membership = await store.findWorkspaceForUser(
        actor.userId,
        actor.email,
        actor.fullName
      );
      if (!membership) {
        res.status(404).json({ error: "NO_WORKSPACE" });
        return;
      }
      if (!canManageWorkspace(membership.member.role)) {
        res.status(403).json({
          error: "FORBIDDEN",
          message: "Only workspace owners or admins can invite teammates.",
        });
        return;
      }
      const body = CreateWorkspaceInviteSchema.parse(req.body);
      const invite = await store.createInvite({
        workspaceId: membership.workspace.id,
        email: body.email,
        role: body.role,
        invitedByEmail: membership.member.email,
      });
      await cacheInvalidatePrefix("workspace:me:");
      res.status(201).json({
        invite,
        invitePath: `/signup?invite=${invite.token}`,
      });
    }
  );

  router.delete(
    "/invites/:id",
    requireConsoleAuth,
    async (req: Request, res: Response) => {
      const actor = resolveActor(req);
      const membership = await store.findWorkspaceForUser(
        actor.userId,
        actor.email,
        actor.fullName
      );
      if (!membership) {
        res.status(404).json({ error: "NO_WORKSPACE" });
        return;
      }
      if (!canManageWorkspace(membership.member.role)) {
        res.status(403).json({ error: "FORBIDDEN" });
        return;
      }
      const ok = await store.revokeInvite(
        membership.workspace.id,
        String(req.params.id)
      );
      if (!ok) {
        res.status(404).json({ error: "INVITE_NOT_FOUND" });
        return;
      }
      await cacheInvalidatePrefix("workspace:me:");
      res.status(204).send();
    }
  );

  router.patch(
    "/members/:userId",
    requireConsoleAuth,
    async (req: Request, res: Response) => {
      const actor = resolveActor(req);
      const membership = await store.findWorkspaceForUser(
        actor.userId,
        actor.email,
        actor.fullName
      );
      if (!membership) {
        res.status(404).json({ error: "NO_WORKSPACE" });
        return;
      }
      if (!canManageWorkspace(membership.member.role)) {
        res.status(403).json({ error: "FORBIDDEN" });
        return;
      }
      const body = UpdateMemberRoleSchema.parse(req.body);
      const updated = await store.updateMemberRole(
        membership.workspace.id,
        String(req.params.userId),
        body.role
      );
      if (!updated) {
        res.status(404).json({ error: "MEMBER_NOT_FOUND" });
        return;
      }
      await cacheInvalidatePrefix("workspace:me:");
      res.json({ member: updated });
    }
  );

  router.delete(
    "/members/:userId",
    requireConsoleAuth,
    async (req: Request, res: Response) => {
      const actor = resolveActor(req);
      const membership = await store.findWorkspaceForUser(
        actor.userId,
        actor.email,
        actor.fullName
      );
      if (!membership) {
        res.status(404).json({ error: "NO_WORKSPACE" });
        return;
      }
      if (!canManageWorkspace(membership.member.role)) {
        res.status(403).json({ error: "FORBIDDEN" });
        return;
      }
      const targetUserId = String(req.params.userId);
      const members = await store.listMembers(membership.workspace.id);
      const owners = members.filter((m) => m.role === "OWNER");
      if (owners.length === 1 && owners[0]?.userId === targetUserId) {
        res.status(409).json({
          error: "LAST_OWNER",
          message: "Cannot remove the only workspace owner.",
        });
        return;
      }
      const removed = await store.removeMember(
        membership.workspace.id,
        targetUserId
      );
      if (!removed) {
        res.status(404).json({ error: "MEMBER_NOT_FOUND" });
        return;
      }
      await cacheInvalidatePrefix("workspace:me:");
      res.status(204).send();
    }
  );

  return router;
}
