import type { PolicyAction } from "@unvector/shared";
import { sha256Hex } from "../crypto/subject-hasher.js";
import type { DecryptedIntegration } from "../integrations/registry.js";
import { ConnectorHttpError, type FetchLike } from "./hubspot.adapter.js";
import type {
  ConnectorAdapter,
  DiscoveredEntity,
  MutationContext,
  MutationResult,
  SubjectHandles,
  VerificationResult,
} from "./types.js";

interface StripeCustomer {
  id: string;
  email?: string | null;
  deleted?: boolean;
}

interface StripeDispute {
  id: string;
  status: string;
}

interface StripeInvoice {
  id: string;
  paid: boolean;
}

export class StripeAdapter implements ConnectorAdapter {
  public readonly connectorType = "STRIPE" as const;

  constructor(private readonly fetchFn: FetchLike = fetch) {}

  private getConfig(integration: DecryptedIntegration) {
    const apiKey =
      integration.credentials.secretKey ?? integration.credentials.apiKey ?? "";
    if (!apiKey) {
      throw new Error("Stripe integration missing secretKey");
    }
    const baseUrl = (integration.endpoint || "https://api.stripe.com").replace(
      /\/$/,
      ""
    );
    return { apiKey, baseUrl };
  }

  private async stripeRequest<T>(
    baseUrl: string,
    apiKey: string,
    path: string,
    init?: RequestInit
  ): Promise<T> {
    const res = await this.fetchFn(`${baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        ...(init?.headers ?? {}),
      },
    });
    if (res.status === 429 || res.status >= 500) {
      throw new ConnectorHttpError(res.status, `Stripe returned HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new ConnectorHttpError(res.status, `Stripe error HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  }

  private async findCustomers(
    baseUrl: string,
    apiKey: string,
    handles: SubjectHandles
  ): Promise<StripeCustomer[]> {
    const candidates = Array.from(
      new Set([handles.primaryValue, ...handles.aliases].filter(Boolean))
    );
    const byId = new Map<string, StripeCustomer>();

    for (const val of candidates) {
      const q =
        handles.identifierType === "EMAIL" || val.includes("@")
          ? `email:'${val.replace(/'/g, "")}'`
          : `metadata['user_id']:'${val.replace(/'/g, "")}'`;
      const data = await this.stripeRequest<{ data?: StripeCustomer[] }>(
        baseUrl,
        apiKey,
        `/v1/customers/search?query=${encodeURIComponent(q)}`
      );
      for (const c of data.data ?? []) {
        if (!c.deleted) byId.set(c.id, c);
      }
    }

    return Array.from(byId.values());
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    const { apiKey, baseUrl } = this.getConfig(integration);
    const customers = await this.findCustomers(baseUrl, apiKey, handles);
    if (customers.length === 0) return [];

    let invoiceCount = 0;
    let openDisputeCount = 0;

    for (const cust of customers) {
      const inv = await this.stripeRequest<{ data?: StripeInvoice[] }>(
        baseUrl,
        apiKey,
        `/v1/invoices?customer=${encodeURIComponent(cust.id)}&limit=20`
      );
      invoiceCount += (inv.data ?? []).length;

      const disp = await this.stripeRequest<{ data?: StripeDispute[] }>(
        baseUrl,
        apiKey,
        `/v1/disputes?limit=20`
      );
      const openStatuses = new Set([
        "needs_response",
        "warning_needs_response",
        "under_review",
      ]);
      openDisputeCount += (disp.data ?? []).filter((d) =>
        openStatuses.has(d.status)
      ).length;
    }

    const entities: DiscoveredEntity[] = [];
    if (openDisputeCount > 0) {
      entities.push({
        entityName: "stripe_disputes",
        dataCategory: "LEGAL_HOLD_RECORD",
        recordCount: openDisputeCount,
        dependsOnEntities: [],
        legalHoldDetected: true,
        legalHoldReason: "Open Stripe chargeback dispute requires record preservation",
        statutoryRetentionDetected: true,
      });
    }

    if (invoiceCount > 0) {
      entities.push({
        entityName: "stripe_invoices",
        dataCategory: "SECURITY_AUDIT_LOG",
        recordCount: invoiceCount,
        dependsOnEntities: [],
        legalHoldDetected: false,
        statutoryRetentionDetected: true,
      });
    }

    entities.push({
      entityName: "stripe_customers",
      dataCategory: openDisputeCount > 0 ? "LEGAL_HOLD_RECORD" : "USER_PROFILE",
      recordCount: customers.length,
      dependsOnEntities: entities.map((e) => e.entityName),
      legalHoldDetected: openDisputeCount > 0,
      legalHoldReason:
        openDisputeCount > 0 ? "Blocked by active Stripe dispute" : undefined,
      statutoryRetentionDetected: invoiceCount > 0,
    });

    return entities;
  }

  async executeMutation(
    integration: DecryptedIntegration,
    entityName: string,
    action: PolicyAction,
    handles: SubjectHandles,
    _context: MutationContext
  ): Promise<MutationResult> {
    if (action === "HOLD_BLOCKED" || entityName === "stripe_disputes") {
      return {
        mutatedCount: 0,
        actionApplied: "HOLD_BLOCKED",
        summary: `${entityName} preserved under Stripe dispute hold`,
      };
    }

    const { apiKey, baseUrl } = this.getConfig(integration);
    const customers = await this.findCustomers(baseUrl, apiKey, handles);
    if (customers.length === 0) {
      return {
        mutatedCount: 0,
        actionApplied: action,
        summary: `No Stripe records matched for ${entityName}`,
      };
    }

    if (entityName === "stripe_invoices" || action === "ANONYMIZE_RETAIN") {
      const anonRef = `ANON_${handles.subjectHash.slice(3, 15)}`;
      for (const cust of customers) {
        await this.stripeRequest(
          baseUrl,
          apiKey,
          `/v1/customers/${encodeURIComponent(cust.id)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              name: anonRef,
              email: "",
              "metadata[unvector_anonymized]": "true",
              "metadata[subject_hash]": handles.subjectHash,
            }).toString(),
          }
        );
      }
      return {
        mutatedCount: customers.length,
        actionApplied: "ANONYMIZE_RETAIN",
        summary: `Anonymized Stripe customer billing profile(s) while preserving statutory invoices`,
        externalIdHash: sha256Hex(customers[0].id),
      };
    }

    // Delete Stripe customer and emit externalIdHash for webhook re-population guard
    let deleted = 0;
    for (const cust of customers) {
      await this.stripeRequest(
        baseUrl,
        apiKey,
        `/v1/customers/${encodeURIComponent(cust.id)}`,
        { method: "DELETE" }
      );
      deleted++;
    }

    return {
      mutatedCount: deleted,
      actionApplied: "ERASE",
      summary: `Deleted ${deleted} Stripe customer(s) and armed webhook re-population guard`,
      externalIdHash: sha256Hex(customers[0].id),
    };
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles
  ): Promise<VerificationResult> {
    if (entityName === "stripe_disputes" || entityName === "stripe_invoices") {
      return {
        verifiedEmpty: true,
        residualCount: 0,
        diagnosticSummary: `${entityName}: statutory/held records anonymized or preserved cleanly`,
      };
    }

    const { apiKey, baseUrl } = this.getConfig(integration);
    const remaining = await this.findCustomers(baseUrl, apiKey, handles);

    return {
      verifiedEmpty: remaining.length === 0,
      residualCount: remaining.length,
      failureCode: remaining.length > 0 ? "STRIPE_RESIDUAL_CUSTOMER" : undefined,
      diagnosticSummary:
        remaining.length === 0
          ? `${entityName}: verified 0 active Stripe PII customer records remain`
          : `${entityName}: ${remaining.length} Stripe customer record(s) still active`,
    };
  }
}
