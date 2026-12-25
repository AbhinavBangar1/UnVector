import type { PolicyAction } from "@unvector/shared";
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

export class WebhookAdapter implements ConnectorAdapter {
  public readonly connectorType = "CUSTOM_WEBHOOK" as const;

  constructor(private readonly fetchFn: FetchLike = fetch) {}

  private buildHeaders(integration: DecryptedIntegration): Record<string, string> {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (integration.credentials.bearerToken) {
      headers.Authorization = `Bearer ${integration.credentials.bearerToken}`;
    }
    return headers;
  }

  private getBaseUrl(integration: DecryptedIntegration): string {
    if (!integration.endpoint) {
      throw new Error("CUSTOM_WEBHOOK integration missing endpoint URL");
    }
    return integration.endpoint.replace(/\/$/, "");
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    const base = this.getBaseUrl(integration);
    const res = await this.fetchFn(`${base}/discover`, {
      method: "POST",
      headers: this.buildHeaders(integration),
      body: JSON.stringify({
        subjectHash: handles.subjectHash,
        identifierType: handles.identifierType,
        lookupKey: integration.lookupKey,
        identifier: handles.primaryValue,
        aliases: handles.aliases,
      }),
    });

    if (res.status === 429 || res.status >= 500) {
      throw new ConnectorHttpError(res.status, `Webhook discover HTTP ${res.status}`);
    }
    if (!res.ok) return [];

    const data = (await res.json()) as { recordCount?: number; entityName?: string };
    const count = Number(data.recordCount ?? 0);
    if (count === 0) return [];

    return [
      {
        entityName: data.entityName ?? "webhook_records",
        dataCategory: "USER_PROFILE",
        recordCount: count,
        dependsOnEntities: [],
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

    const base = this.getBaseUrl(integration);
    const res = await this.fetchFn(`${base}/erase`, {
      method: "POST",
      headers: {
        ...this.buildHeaders(integration),
        "Idempotency-Key": context.idempotencyKey,
      },
      body: JSON.stringify({
        subjectHash: handles.subjectHash,
        action,
        identifier: handles.primaryValue,
        aliases: handles.aliases,
      }),
    });

    if (res.status === 429 || res.status >= 500) {
      throw new ConnectorHttpError(res.status, `Webhook erase HTTP ${res.status}`);
    }
    if (!res.ok) {
      throw new ConnectorHttpError(res.status, `Webhook erase error ${res.status}`);
    }

    const data = (await res.json()) as { mutatedCount?: number };
    return {
      mutatedCount: Number(data.mutatedCount ?? 1),
      actionApplied: action,
      summary: `Custom webhook erased ${Number(data.mutatedCount ?? 1)} record(s)`,
    };
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles
  ): Promise<VerificationResult> {
    const base = this.getBaseUrl(integration);
    const res = await this.fetchFn(`${base}/verify`, {
      method: "POST",
      headers: this.buildHeaders(integration),
      body: JSON.stringify({
        subjectHash: handles.subjectHash,
        identifier: handles.primaryValue,
        aliases: handles.aliases,
      }),
    });

    if (!res.ok) {
      return {
        verifiedEmpty: false,
        residualCount: 1,
        failureCode: "WEBHOOK_VERIFY_ERROR",
        diagnosticSummary: `${entityName}: webhook verification returned HTTP ${res.status}`,
      };
    }

    const data = (await res.json()) as { residualCount?: number };
    const residual = Number(data.residualCount ?? 0);
    return {
      verifiedEmpty: residual === 0,
      residualCount: residual,
      failureCode: residual > 0 ? "WEBHOOK_RESIDUAL_RECORDS" : undefined,
      diagnosticSummary:
        residual === 0
          ? `${entityName}: webhook verified 0 records remain`
          : `${entityName}: webhook reported ${residual} residual record(s)`,
    };
  }
}
