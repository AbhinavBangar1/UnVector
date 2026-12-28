import { describe, expect, it } from "vitest";
import { InMemoryWorkspaceStore } from "../engine/workspace-store.js";

describe("InMemoryWorkspaceStore (multi-user workspaces & invites)", () => {
  it("bootstraps founder workspace as OWNER and lets invited employees join with assigned role", async () => {
    const store = new InMemoryWorkspaceStore();

    const founder = await store.bootstrapWorkspace({
      userId: "usr-founder-1",
      email: "founder@startup.io",
      fullName: "Maya Lin",
      workspaceName: "Startup IO",
    });

    expect(founder.workspace.name).toBe("Startup IO");
    expect(founder.member.role).toBe("OWNER");

    const invite = await store.createInvite({
      workspaceId: founder.workspace.id,
      email: "counsel@startup.io",
      role: "DPO",
      invitedByEmail: "founder@startup.io",
    });

    const preview = await store.getInviteByToken(invite.token);
    expect(preview?.workspaceName).toBe("Startup IO");
    expect(preview?.invite.role).toBe("DPO");

    const employee = await store.bootstrapWorkspace({
      userId: "usr-emp-1",
      email: "counsel@startup.io",
      fullName: "Sam Patel",
      inviteToken: invite.token,
    });

    expect(employee.workspace.id).toBe(founder.workspace.id);
    expect(employee.member.role).toBe("DPO");

    // Accepted invite cannot be reused
    expect(await store.getInviteByToken(invite.token)).toBeNull();

    const members = await store.listMembers(founder.workspace.id);
    expect(members).toHaveLength(2);
  });

  it("supports domain auto-join and member role management", async () => {
    const store = new InMemoryWorkspaceStore();
    const founder = await store.bootstrapWorkspace({
      userId: "usr-owner-2",
      email: "owner@acme-privacy.com",
      fullName: "Jordan Lee",
      workspaceName: "Acme Privacy",
    });

    await store.updateWorkspaceSettings(founder.workspace.id, {
      allowedDomain: "acme-privacy.com",
    });

    const autoJoined = await store.findWorkspaceForUser(
      "usr-sso-emp",
      "auditor@acme-privacy.com",
      "Priya Nair"
    );
    expect(autoJoined?.workspace.id).toBe(founder.workspace.id);
    expect(autoJoined?.member.role).toBe("DPO");

    const updated = await store.updateMemberRole(
      founder.workspace.id,
      "usr-sso-emp",
      "AUDITOR"
    );
    expect(updated?.role).toBe("AUDITOR");

    const removed = await store.removeMember(founder.workspace.id, "usr-sso-emp");
    expect(removed).toBe(true);
  });
});
