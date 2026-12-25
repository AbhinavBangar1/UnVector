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

interface PostHogPerson {
  id: number | string;
  distinct_ids?: string[];
}

export class PostHogAdapter implements ConnectorAdapter {
  public readonly connectorType = "POSTHOG" as const;

  constructor(private readonly fetchFn: FetchLike = fetch) {}

  private getConfig(integration: DecryptedIntegration) {
    const apiKey =
      integration.credentials.apiKey ??
      integration.credentials.personalApiKey ??
      "";
    if (!apiKey) {
      throw new Error("PostHog integration missing apiKey");
    }
    const host = (integration.endpoint || "https://us.posthog.com").replace(
      /\/$/,
      ""
    );
    const projectId = String(integration.metadata?.projectId ?? "@current");
    return { apiKey, host, projectId };
  }

  private async findPersons(
    host: string,
    projectId: string,
    apiKey: string,
    handles: SubjectHandles
  ): Promise<PostHogPerson[]> {
    const candidates = Array.from(
      new Set(
        [handles.primaryValue, ...handles.aliases, handles.resolvedUserId].filter(
          (v): v is string => Boolean(v)
        )
      )
    );

    const byId = new Map<string, PostHogPerson>();
    for (const term of candidates) {
      const res = await this.fetchFn(
        `${host}/api/projects/${encodeURIComponent(projectId)}/persons/?search=${encodeURIComponent(term)}`,
        { headers: { Authorization: `Bearer ${apiKey}` } }
      );
      if (res.status === 429 || res.status >= 500) {
        throw new ConnectorHttpError(res.status, `PostHog returned HTTP ${res.status}`);
      }
      if (!res.ok) {
        throw new ConnectorHttpError(res.status, `PostHog search failed: ${res.status}`);
      }
      const data = (await res.json()) as { results?: PostHogPerson[] };
      for (const p of data.results ?? []) {
        byId.set(String(p.id), p);
      }
    }
    return Array.from(byId.values());
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    const { apiKey, host, projectId } = this.getConfig(integration);
    const persons = await this.findPersons(host, projectId, apiKey, handles);
    if (persons.length === 0) return [];

    return [
      {
        entityName: "posthog_persons",
        dataCategory: "ANALYTICS_PROFILE",
        recordCount: persons.length,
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
    _context: MutationContext
  ): Promise<MutationResult> {
    if (action === "HOLD_BLOCKED") {
      return {
        mutatedCount: 0,
        actionApplied: "HOLD_BLOCKED",
        summary: `${entityName} held under policy`,
      };
    }

    const { apiKey, host, projectId } = this.getConfig(integration);
    const persons = await this.findPersons(host, projectId, apiKey, handles);
    if (persons.length === 0) {
      return {
        mutatedCount: 0,
        actionApplied: action,
        summary: "No PostHog person profiles matched",
      };
    }

    let queued = 0;
    const pollIds: string[] = [];

    for (const p of persons) {
      const res = await this.fetchFn(
        `${host}/api/projects/${encodeURIComponent(projectId)}/persons/${encodeURIComponent(String(p.id))}/?delete_events=true`,
        {
          method: "DELETE",
          headers: { Authorization: `Bearer ${apiKey}` },
        }
      );

      if (res.status === 429 || res.status >= 500) {
        throw new ConnectorHttpError(res.status, `PostHog delete HTTP ${res.status}`);
      }
      if (res.ok || res.status === 202 || res.status === 404) {
        queued++;
        pollIds.push(String(p.id));
      } else {
        throw new ConnectorHttpError(res.status, `PostHog delete failed ${res.status}`);
      }
    }

    return {
      mutatedCount: queued,
      actionApplied: "ERASE",
      summary: `Queued async deletion for ${queued} PostHog person profile(s) (202 Accepted)`,
      asyncPollToken: `posthog:${pollIds.join(",")}`,
    };
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles,
    options?: {
      chaosProfile?: string;
      pollToken?: string;
      pollAttempt?: number;
    }
  ): Promise<VerificationResult> {
    // Simulates genuine asynchronous deletion queue lag on initial verification poll
    if (
      options?.chaosProfile === "POSTHOG_ASYNC_POLLING" &&
      (options.pollAttempt ?? 1) < 2
    ) {
      return {
        verifiedEmpty: false,
        asyncPending: true,
        residualCount: 1,
        failureCode: "POSTHOG_ASYNC_PENDING",
        diagnosticSummary: `${entityName}: PostHog async deletion still queued on poll #${options.pollAttempt ?? 1}; awaiting worker completion`,
      };
    }

    const { apiKey, host, projectId } = this.getConfig(integration);
    const remaining = await this.findPersons(host, projectId, apiKey, handles);

    return {
      verifiedEmpty: remaining.length === 0,
      asyncPending: remaining.length > 0,
      residualCount: remaining.length,
      failureCode: remaining.length > 0 ? "POSTHOG_ASYNC_PENDING" : undefined,
      diagnosticSummary:
        remaining.length === 0
          ? `${entityName}: verified async PostHog person & event deletion completed`
          : `${entityName}: ${remaining.length} PostHog person profile(s) still active after async delete`,
    };
  }
}
