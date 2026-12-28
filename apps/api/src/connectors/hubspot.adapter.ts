import type { PolicyAction } from "@unvector/shared";
import type { DecryptedIntegration } from "../integrations/registry.js";
import type {
  ConnectorAdapter,
  DiscoveredEntity,
  MutationContext,
  MutationResult,
  SubjectHandles,
  VerificationResult,
} from "./types.js";

export class ConnectorHttpError extends Error {
  public readonly statusCode: number;
  public readonly retryAfterMs?: number;

  constructor(statusCode: number, message: string, retryAfterMs?: number) {
    super(message);
    this.name = "ConnectorHttpError";
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface HubSpotSearchResult {
  results?: Array<{ id: string; properties?: Record<string, string | null> }>;
}

export class HubSpotAdapter implements ConnectorAdapter {
  public readonly connectorType = "HUBSPOT_CRM" as const;
  private readonly chaosAttemptTracker = new Map<string, number>();

  constructor(private readonly fetchFn: FetchLike = fetch) {}

  private getConfig(integration: DecryptedIntegration) {
    const token =
      integration.credentials.accessToken ??
      integration.credentials.token ??
      integration.credentials.apiKey ??
      "";
    if (!token) {
      throw new Error("HubSpot integration missing accessToken");
    }
    const baseUrl = (integration.endpoint || "https://api.hubapi.com").replace(
      /\/$/,
      ""
    );
    return { token, baseUrl };
  }

  private async searchContacts(
    baseUrl: string,
    token: string,
    handles: SubjectHandles
  ): Promise<string[]> {
    const candidates = Array.from(
      new Set([handles.primaryValue, ...handles.aliases].filter(Boolean))
    );
    if (candidates.length === 0) return [];

    const prop =
      handles.identifierType === "PHONE"
        ? "phone"
        : handles.identifierType === "USER_ID"
          ? String(handles.resolvedUserId ? "email" : "hs_object_id")
          : "email";

    const filterGroups = candidates.map((val) => ({
      filters: [{ propertyName: prop, operator: "EQ", value: val }],
    }));

    const res = await this.fetchFn(`${baseUrl}/crm/v3/objects/contacts/search`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ filterGroups, properties: ["email", "phone"], limit: 20 }),
    });

    if (res.status === 429 || res.status >= 500) {
      const retryAfterSec = Number(res.headers.get("retry-after") ?? "0");
      throw new ConnectorHttpError(
        res.status,
        `HubSpot search returned HTTP ${res.status}`,
        retryAfterSec > 0 ? retryAfterSec * 1000 : undefined
      );
    }
    if (!res.ok) {
      throw new ConnectorHttpError(res.status, `HubSpot search failed: ${res.status}`);
    }

    const data = (await res.json()) as HubSpotSearchResult;
    return (data.results ?? []).map((r) => r.id);
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    const { token, baseUrl } = this.getConfig(integration);
    const contactIds = await this.searchContacts(baseUrl, token, handles);
    if (contactIds.length === 0) return [];

    return [
      {
        entityName: "hubspot_contacts",
        dataCategory: "MARKETING_PROFILE",
        recordCount: contactIds.length,
        dependsOnEntities: handles.resolvedUserId ? ["app_users"] : [],
        legalHoldDetected: false,
        statutoryRetentionDetected: false,
      },
    ];
  }

  async executeMutation(
    integration: DecryptedIntegration,
    entityName: string,
    action: PolicyAction,
    handles: SubjectHandles,
    context: MutationContext
  ): Promise<MutationResult> {
    if (action === "HOLD_BLOCKED") {
      return {
        mutatedCount: 0,
        actionApplied: "HOLD_BLOCKED",
        summary: `${entityName} held under policy`,
      };
    }

    if (context.chaosProfile === "CRM_429_AND_503_RECOVERY") {
      const count = (this.chaosAttemptTracker.get(context.idempotencyKey) ?? 0) + 1;
      this.chaosAttemptTracker.set(context.idempotencyKey, count);
      if (count === 1) {
        throw new ConnectorHttpError(429, "Simulated HubSpot rate limit (429)", 50);
      }
      if (count === 2) {
        throw new ConnectorHttpError(503, "Simulated HubSpot upstream timeout (503)");
      }
    }

    const { token, baseUrl } = this.getConfig(integration);
    const contactIds = await this.searchContacts(baseUrl, token, handles);

    let deleted = 0;
    for (const id of contactIds) {
      const res = await this.fetchFn(
        `${baseUrl}/crm/v3/objects/contacts/${encodeURIComponent(id)}`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (res.status === 429 || res.status >= 500) {
        const retryAfterSec = Number(res.headers.get("retry-after") ?? "0");
        throw new ConnectorHttpError(
          res.status,
          `HubSpot delete returned HTTP ${res.status}`,
          retryAfterSec > 0 ? retryAfterSec * 1000 : undefined
        );
      }
      if (res.ok || res.status === 404) {
        deleted++;
      } else {
        throw new ConnectorHttpError(res.status, `HubSpot delete error ${res.status}`);
      }
    }

    return {
      mutatedCount: deleted,
      actionApplied: "ERASE",
      summary: `Removed ${deleted} HubSpot contact record(s)`,
    };
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles
  ): Promise<VerificationResult> {
    const { token, baseUrl } = this.getConfig(integration);
    const remaining = await this.searchContacts(baseUrl, token, handles);

    return {
      verifiedEmpty: remaining.length === 0,
      residualCount: remaining.length,
      failureCode: remaining.length > 0 ? "HUBSPOT_RESIDUAL_CONTACT" : undefined,
      diagnosticSummary:
        remaining.length === 0
          ? `${entityName}: verified 0 contacts remain in HubSpot CRM`
          : `${entityName}: ${remaining.length} contact(s) still found in HubSpot search`,
    };
  }
}
