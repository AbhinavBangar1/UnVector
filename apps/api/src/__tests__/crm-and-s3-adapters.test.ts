import { describe, expect, it } from "vitest";
import {
  ConnectorHttpError,
  HubSpotAdapter,
  type FetchLike,
} from "../connectors/hubspot.adapter.js";
import {
  S3ObjectAdapter,
  type ObjectStoreClient,
} from "../connectors/s3-object.adapter.js";
import type { SubjectHandles } from "../connectors/types.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const baseIntegration = (
  connectorType: "HUBSPOT_CRM" | "R2_LOGS" | "AWS_S3"
): DecryptedIntegration => ({
  id: "33333333-3333-3333-3333-333333333333",
  workspaceId: "00000000-0000-0000-0000-000000000001",
  name: `${connectorType} Test`,
  connectorType,
  endpoint: "https://mock.local",
  lookupKey: "email",
  defaultPolicy: "ERASE",
  credentialKeys: ["token"],
  credentials: {
    accessToken: "hs_tok",
    bucket: "test-bucket",
    accessKeyId: "ak",
    secretAccessKey: "sk",
  },
  metadata: {},
  status: "CONNECTED",
  lastLatencyMs: 15,
  lastTestedAt: null,
  createdAt: new Date().toISOString(),
});

describe("HubSpotAdapter & S3ObjectAdapter (R2 + S3)", () => {
  const handles: SubjectHandles = {
    subjectHash: "v1:af5451c17362944d",
    identifierType: "EMAIL",
    primaryValue: "rina.chevalier.2@northstar.test",
    aliases: ["rina.legacy2@northstar.test"],
    resolvedUserId: "usr_00002",
  };

  it("discovers and deletes HubSpot contacts and surfaces 429 errors for backoff", async () => {
    const contacts = new Map<string, string>([
      ["hs_002", "rina.legacy2@northstar.test"],
    ]);

    const fakeFetch: FetchLike = async (url, init) => {
      if (url.endsWith("/contacts/search")) {
        const body = JSON.parse(String(init?.body)) as {
          filterGroups: Array<{ filters: Array<{ value: string }> }>;
        };
        const queries = body.filterGroups.map((g) => g.filters[0].value);
        const results = Array.from(contacts.entries())
          .filter(([, email]) => queries.includes(email))
          .map(([id, email]) => ({ id, properties: { email } }));
        return new Response(JSON.stringify({ results }), { status: 200 });
      }
      if (init?.method === "DELETE") {
        const id = url.split("/").pop() ?? "";
        contacts.delete(id);
        return new Response(null, { status: 204 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const adapter = new HubSpotAdapter(fakeFetch);
    const integration = baseIntegration("HUBSPOT_CRM");

    const discovered = await adapter.discover(integration, handles);
    expect(discovered[0].recordCount).toBe(1);

    // First attempt in chaos mode raises 429 for backoff middleware
    await expect(
      adapter.executeMutation(integration, "hubspot_contacts", "ERASE", handles, {
        jobId: "j1",
        nodeId: "n_hs",
        idempotencyKey: "j1:n_hs",
        chaosProfile: "CRM_429_AND_503_RECOVERY",
      })
    ).rejects.toBeInstanceOf(ConnectorHttpError);

    // Clean execution deletes contact and verifies empty
    const mut = await adapter.executeMutation(
      integration,
      "hubspot_contacts",
      "ERASE",
      handles,
      { jobId: "j1", nodeId: "n_hs_clean", idempotencyKey: "j1:n_hs_clean" }
    );
    expect(mut.mutatedCount).toBe(1);

    const ver = await adapter.verifyAbsent(integration, "hubspot_contacts", handles);
    expect(ver.verifiedEmpty).toBe(true);
  });

  it("redacts R2 JSONL log lines into zero-PII tombstones and verifies clean", async () => {
    const store = new Map<string, string>([
      [
        "logs/2026-08.jsonl",
        [
          JSON.stringify({
            activity_id: "act_1",
            event_time: "2026-08-01T10:00:00Z",
            event_type: "SEND_EMAIL",
            email: "rina.legacy2@northstar.test",
            details: "Sent welcome to rina.legacy2@northstar.test",
          }),
          JSON.stringify({
            activity_id: "act_other",
            event_time: "2026-08-01T11:00:00Z",
            event_type: "SEND_EMAIL",
            email: "other.person@acme.test",
          }),
        ].join("\n"),
      ],
    ]);

    const fakeS3: ObjectStoreClient = {
      async listKeys() {
        return Array.from(store.keys());
      },
      async getText(k) {
        return store.get(k) ?? "";
      },
      async putText(k, body) {
        store.set(k, body);
      },
      async deleteKey(k) {
        store.delete(k);
      },
    };

    const r2 = new S3ObjectAdapter("R2_LOGS", fakeS3);
    const integration = baseIntegration("R2_LOGS");

    const discovered = await r2.discover(integration, handles);
    expect(discovered[0].recordCount).toBe(1);

    const mut = await r2.executeMutation(
      integration,
      "append_only_event_logs",
      "ERASE",
      handles,
      { jobId: "j1", nodeId: "n_r2", idempotencyKey: "j1:n_r2" }
    );
    expect(mut.mutatedCount).toBe(1);
    expect(mut.actionApplied).toBe("TOMBSTONED");

    const updatedLog = store.get("logs/2026-08.jsonl") ?? "";
    expect(updatedLog).not.toContain("rina.legacy2@northstar.test");
    expect(updatedLog).toContain("other.person@acme.test");
    expect(updatedLog).toContain(handles.subjectHash);

    const ver = await r2.verifyAbsent(integration, "append_only_event_logs", handles);
    expect(ver.verifiedEmpty).toBe(true);
  });

  it("deletes unstructured support attachment objects from AWS S3 and verifies absent", async () => {
    const keys = new Set<string>([
      "attachments/usr_00002/ticket_1_evidence.pdf",
      "attachments/usr_99999/other.pdf",
    ]);
    const fakeS3: ObjectStoreClient = {
      async listKeys() {
        return Array.from(keys);
      },
      async getText() {
        return "";
      },
      async putText() {},
      async deleteKey(k) {
        keys.delete(k);
      },
    };

    const s3 = new S3ObjectAdapter("AWS_S3", fakeS3);
    const integration = baseIntegration("AWS_S3");

    const discovered = await s3.discover(integration, handles);
    expect(discovered[0].recordCount).toBe(1);

    const mut = await s3.executeMutation(
      integration,
      "s3_user_attachments",
      "ERASE",
      handles,
      { jobId: "j1", nodeId: "n_s3", idempotencyKey: "j1:n_s3" }
    );
    expect(mut.mutatedCount).toBe(1);
    expect(keys.has("attachments/usr_99999/other.pdf")).toBe(true);

    const ver = await s3.verifyAbsent(integration, "s3_user_attachments", handles);
    expect(ver.verifiedEmpty).toBe(true);
  });
});
