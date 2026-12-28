import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../app.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { InMemoryWorkspaceStore } from "../engine/workspace-store.js";

describe("Workspaces & Invites HTTP routes (/api/workspaces)", () => {
  it("supports founder bootstrap, public invite preview, employee join, and RBAC enforcement", async () => {
    const ledger = new InMemoryLedgerStore();
    const workspaceStore = new InMemoryWorkspaceStore();
    const app = createApp({ ledger, workspaceStore });

    // Founder creates a new workspace
    const founderBoot = await request(app)
      .post("/api/workspaces/bootstrap")
      .set("x-unvector-user-id", "usr-founder")
      .set("x-unvector-user-email", "founder@nova.ai")
      .set("x-unvector-user-name", "Elena Vance")
      .send({ workspaceName: "Nova AI" });

    expect(founderBoot.status).toBe(201);
    expect(founderBoot.body.workspace.name).toBe("Nova AI");
    expect(founderBoot.body.member.role).toBe("OWNER");

    // Founder creates an invite for an auditor
    const inviteRes = await request(app)
      .post("/api/workspaces/invites")
      .set("x-unvector-user-id", "usr-founder")
      .set("x-unvector-user-email", "founder@nova.ai")
      .send({ email: "auditor@nova.ai", role: "AUDITOR" });

    expect(inviteRes.status).toBe(201);
    expect(inviteRes.body.invitePath).toMatch(/^\/signup\?invite=inv_/);
    const token = inviteRes.body.invite.token as string;

    // Public invite preview works without auth
    const previewRes = await request(app).get(`/api/workspaces/invites/${token}`);
    expect(previewRes.status).toBe(200);
    expect(previewRes.body.workspaceName).toBe("Nova AI");
    expect(previewRes.body.role).toBe("AUDITOR");

    // Employee joins via invite token
    const joinRes = await request(app)
      .post("/api/workspaces/bootstrap")
      .set("x-unvector-user-id", "usr-auditor")
      .set("x-unvector-user-email", "auditor@nova.ai")
      .set("x-unvector-user-name", "Samir Rao")
      .send({ inviteToken: token });

    expect(joinRes.status).toBe(201);
    expect(joinRes.body.workspace.id).toBe(founderBoot.body.workspace.id);
    expect(joinRes.body.member.role).toBe("AUDITOR");

    // RBAC: AUDITOR cannot invite teammates or update workspace settings
    const forbiddenInvite = await request(app)
      .post("/api/workspaces/invites")
      .set("x-unvector-user-id", "usr-auditor")
      .set("x-unvector-user-email", "auditor@nova.ai")
      .send({ email: "other@nova.ai", role: "DPO" });
    expect(forbiddenInvite.status).toBe(403);

    // Owner updates allowedDomain & promotes auditor to DPO
    const domainRes = await request(app)
      .patch("/api/workspaces/me")
      .set("x-unvector-user-id", "usr-founder")
      .set("x-unvector-user-email", "founder@nova.ai")
      .send({ allowedDomain: "nova.ai" });
    expect(domainRes.status).toBe(200);
    expect(domainRes.body.workspace.allowedDomain).toBe("nova.ai");

    const roleRes = await request(app)
      .patch("/api/workspaces/members/usr-auditor")
      .set("x-unvector-user-id", "usr-founder")
      .set("x-unvector-user-email", "founder@nova.ai")
      .send({ role: "DPO" });
    expect(roleRes.status).toBe(200);
    expect(roleRes.body.member.role).toBe("DPO");

    // Cannot remove the last OWNER
    const lastOwnerDel = await request(app)
      .delete("/api/workspaces/members/usr-founder")
      .set("x-unvector-user-id", "usr-founder")
      .set("x-unvector-user-email", "founder@nova.ai");
    expect(lastOwnerDel.status).toBe(409);
  });
});
