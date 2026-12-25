import { describe, expect, it } from "vitest";
import type { FetchLike } from "../connectors/hubspot.adapter.js";
import { PostHogAdapter } from "../connectors/posthog.adapter.js";
import { StripeAdapter } from "../connectors/stripe.adapter.js";
import type { SubjectHandles } from "../connectors/types.js";
import { WebhookAdapter } from "../connectors/webhook.adapter.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

const makeIntegration = (
  connectorType: "STRIPE" | "POSTHOG" | "CUSTOM_WEBHOOK"
): DecryptedIntegration => ({
  id: "44444444-4444-4444-4444-444444444444",
  workspaceId: "00000000-0000-0000-0000-000000000001",
  name: `${connectorType} Test`,
  connectorType,
  endpoint: "https://mock.api.local",
  lookupKey: "email",
  defaultPolicy: "ERASE",
  credentialKeys: ["apiKey"],
  credentials: {
    secretKey: "sk_test_123",
    apiKey: "phx_test_123",
    bearerToken: "wh_tok_123",
  },
  metadata: { projectId: "99" },
  status: "CONNECTED",
  lastLatencyMs: 25,
  lastTestedAt: null,
  createdAt: new Date().toISOString(),
});

describe("Stripe, PostHog, and Custom Webhook adapters", () => {
  const handles: SubjectHandles = {
    subjectHash: "v1:fa8517874c3d9ddf",
    identifierType: "EMAIL",
    primaryValue: "thabo.chevalier.5@fastmail.test",
    aliases: [],
    resolvedUserId: "usr_00005",
  };

  it("discovers Stripe dispute holds + statutory invoices and anonymizes/deletes cleanly", async () => {
    const customers = new Map([
      ["cus_005", { id: "cus_005", email: "thabo.chevalier.5@fastmail.test", deleted: false }],
    ]);

    const fakeFetch: FetchLike = async (url, init) => {
      if (url.includes("/v1/customers/search")) {
        const list = Array.from(customers.values()).filter((c) => !c.deleted);
        return new Response(JSON.stringify({ data: list }), { status: 200 });
      }
      if (url.includes("/v1/invoices")) {
        return new Response(
          JSON.stringify({ data: [{ id: "in_5_1", paid: true }] }),
          { status: 200 }
        );
      }
      if (url.includes("/v1/disputes")) {
        return new Response(
          JSON.stringify({ data: [{ id: "dp_5", status: "needs_response" }] }),
          { status: 200 }
        );
      }
      if (init?.method === "POST" && url.includes("/v1/customers/cus_005")) {
        return new Response(JSON.stringify({ id: "cus_005" }), { status: 200 });
      }
      if (init?.method === "DELETE" && url.includes("/v1/customers/cus_005")) {
        customers.set("cus_005", { id: "cus_005", email: "", deleted: true });
        return new Response(JSON.stringify({ id: "cus_005", deleted: true }), {
          status: 200,
        });
      }
      return new Response("Not Found", { status: 404 });
    };

    const stripe = new StripeAdapter(fakeFetch);
    const integration = makeIntegration("STRIPE");

    const discovered = await stripe.discover(integration, handles);
    expect(discovered.map((d) => d.entityName)).toEqual([
      "stripe_disputes",
      "stripe_invoices",
      "stripe_customers",
    ]);
    expect(discovered[0].legalHoldDetected).toBe(true);
    expect(discovered[2].dependsOnEntities).toEqual([
      "stripe_disputes",
      "stripe_invoices",
    ]);

    const invMut = await stripe.executeMutation(
      integration,
      "stripe_invoices",
      "ANONYMIZE_RETAIN",
      handles,
      { jobId: "j1", nodeId: "n_inv", idempotencyKey: "j1:n_inv" }
    );
    expect(invMut.actionApplied).toBe("ANONYMIZE_RETAIN");

    const custMut = await stripe.executeMutation(
      integration,
      "stripe_customers",
      "ERASE",
      handles,
      { jobId: "j1", nodeId: "n_cus", idempotencyKey: "j1:n_cus" }
    );
    expect(custMut.externalIdHash?.startsWith("sha256:")).toBe(true);

    const ver = await stripe.verifyAbsent(integration, "stripe_customers", handles);
    expect(ver.verifiedEmpty).toBe(true);
  });

  it("handles PostHog 202 async deletion polling and flags pending state on first check", async () => {
    let personPresent = true;
    const fakeFetch: FetchLike = async (url, init) => {
      if (init?.method === "DELETE") {
        personPresent = false;
        return new Response(JSON.stringify({ status: "queued" }), { status: 202 });
      }
      if (url.includes("/persons/")) {
        return new Response(
          JSON.stringify({ results: personPresent ? [{ id: 77 }] : [] }),
          { status: 200 }
        );
      }
      return new Response("Not Found", { status: 404 });
    };

    const posthog = new PostHogAdapter(fakeFetch);
    const integration = makeIntegration("POSTHOG");

    const discovered = await posthog.discover(integration, handles);
    expect(discovered[0].recordCount).toBe(1);

    const mut = await posthog.executeMutation(
      integration,
      "posthog_persons",
      "ERASE",
      handles,
      { jobId: "j2", nodeId: "n_ph", idempotencyKey: "j2:n_ph" }
    );
    expect(mut.asyncPollToken).toBe("posthog:77");

    // First poll in async chaos mode returns pending
    const poll1 = await posthog.verifyAbsent(integration, "posthog_persons", handles, {
      chaosProfile: "POSTHOG_ASYNC_POLLING",
      pollAttempt: 1,
    });
    expect(poll1.verifiedEmpty).toBe(false);
    expect(poll1.asyncPending).toBe(true);
    expect(poll1.failureCode).toBe("POSTHOG_ASYNC_PENDING");

    // Second poll confirms person is gone
    const poll2 = await posthog.verifyAbsent(integration, "posthog_persons", handles, {
      chaosProfile: "POSTHOG_ASYNC_POLLING",
      pollAttempt: 2,
    });
    expect(poll2.verifiedEmpty).toBe(true);
  });

  it("supports custom user webhook discovery, deletion, and verification", async () => {
    let records = 3;
    const fakeFetch: FetchLike = async (url) => {
      if (url.endsWith("/discover")) {
        return new Response(JSON.stringify({ recordCount: records }), { status: 200 });
      }
      if (url.endsWith("/erase")) {
        const prev = records;
        records = 0;
        return new Response(JSON.stringify({ mutatedCount: prev }), { status: 200 });
      }
      if (url.endsWith("/verify")) {
        return new Response(JSON.stringify({ residualCount: records }), { status: 200 });
      }
      return new Response("Not Found", { status: 404 });
    };

    const wh = new WebhookAdapter(fakeFetch);
    const integration = makeIntegration("CUSTOM_WEBHOOK");

    const disc = await wh.discover(integration, handles);
    expect(disc[0].recordCount).toBe(3);

    const mut = await wh.executeMutation(
      integration,
      "webhook_records",
      "ERASE",
      handles,
      { jobId: "j3", nodeId: "n_wh", idempotencyKey: "j3:n_wh" }
    );
    expect(mut.mutatedCount).toBe(3);

    const ver = await wh.verifyAbsent(integration, "webhook_records", handles);
    expect(ver.verifiedEmpty).toBe(true);
  });
});
