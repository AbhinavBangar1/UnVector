import {
  DeleteObjectCommand,
  GetObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { ConnectorType, PolicyAction } from "@unvector/shared";
import type { DecryptedIntegration } from "../integrations/registry.js";
import type {
  ConnectorAdapter,
  DiscoveredEntity,
  MutationContext,
  MutationResult,
  SubjectHandles,
  VerificationResult,
} from "./types.js";

export interface ObjectStoreClient {
  listKeys(prefix: string): Promise<string[]>;
  getText(key: string): Promise<string>;
  putText(key: string, body: string, contentType?: string): Promise<void>;
  deleteKey(key: string): Promise<void>;
}

function createS3ClientWrapper(integration: DecryptedIntegration): ObjectStoreClient {
  const bucket =
    integration.credentials.bucket ??
    String(integration.metadata?.bucket ?? "");
  const accessKeyId = integration.credentials.accessKeyId ?? "";
  const secretAccessKey = integration.credentials.secretAccessKey ?? "";
  const region = integration.credentials.region ?? "auto";

  if (!bucket || !accessKeyId || !secretAccessKey) {
    throw new Error(`${integration.connectorType} missing bucket or S3 credentials`);
  }

  const s3 = new S3Client({
    region,
    endpoint: integration.endpoint ?? undefined,
    credentials: { accessKeyId, secretAccessKey },
    forcePathStyle: Boolean(integration.endpoint),
  });

  return {
    async listKeys(prefix: string) {
      const res = await s3.send(
        new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix })
      );
      return (res.Contents ?? [])
        .map((c) => c.Key)
        .filter((k): k is string => Boolean(k));
    },
    async getText(key: string) {
      const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
      return (await res.Body?.transformToString("utf8")) ?? "";
    },
    async putText(key: string, body: string, contentType = "application/x-ndjson") {
      await s3.send(
        new PutObjectCommand({
          Bucket: bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
        })
      );
    },
    async deleteKey(key: string) {
      await s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
    },
  };
}

function createSupabaseStorageClientWrapper(
  integration: DecryptedIntegration
): ObjectStoreClient {
  const bucket =
    integration.credentials.bucket ??
    String(integration.metadata?.bucket ?? "unvector-attachments");
  const supabaseUrl = (
    integration.endpoint ||
    integration.credentials.supabaseUrl ||
    ""
  ).replace(/\/$/, "");
  const serviceRoleKey =
    integration.credentials.serviceRoleKey ??
    integration.credentials.apiKey ??
    "";

  if (!bucket || !supabaseUrl || !serviceRoleKey) {
    throw new Error(
      "SUPABASE_STORAGE missing Project URL, bucket, or serviceRoleKey"
    );
  }

  const authHeaders = {
    apikey: serviceRoleKey,
    Authorization: `Bearer ${serviceRoleKey}`,
  };

  async function listFolder(prefix: string): Promise<string[]> {
    const cleanPrefix = prefix.replace(/^\/+|\/+$/g, "");
    const res = await fetch(
      `${supabaseUrl}/storage/v1/object/list/${encodeURIComponent(bucket)}`,
      {
        method: "POST",
        headers: { ...authHeaders, "Content-Type": "application/json" },
        body: JSON.stringify({
          prefix: cleanPrefix,
          limit: 1000,
          offset: 0,
        }),
      }
    );
    if (!res.ok) {
      throw new Error(`Supabase Storage list failed (${res.status})`);
    }
    const entries = (await res.json()) as Array<{
      name: string;
      id: string | null;
    }>;
    const keys: string[] = [];
    for (const entry of entries) {
      const fullPath = cleanPrefix ? `${cleanPrefix}/${entry.name}` : entry.name;
      if (entry.id === null) {
        const nested = await listFolder(fullPath);
        keys.push(...nested);
      } else {
        keys.push(fullPath);
      }
    }
    return keys;
  }

  return {
    listKeys: (prefix: string) => listFolder(prefix),
    async getText(key: string) {
      const cleanKey = key.replace(/^\/+/, "");
      const res = await fetch(
        `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${cleanKey}`,
        { headers: authHeaders }
      );
      if (!res.ok) return "";
      return await res.text();
    },
    async putText(key: string, body: string, contentType = "application/json") {
      const cleanKey = key.replace(/^\/+/, "");
      const res = await fetch(
        `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${cleanKey}`,
        {
          method: "POST",
          headers: {
            ...authHeaders,
            "Content-Type": contentType,
            "x-upsert": "true",
          },
          body,
        }
      );
      if (!res.ok) {
        throw new Error(`Supabase Storage upload failed (${res.status})`);
      }
    },
    async deleteKey(key: string) {
      const cleanKey = key.replace(/^\/+/, "");
      const res = await fetch(
        `${supabaseUrl}/storage/v1/object/${encodeURIComponent(bucket)}`,
        {
          method: "DELETE",
          headers: { ...authHeaders, "Content-Type": "application/json" },
          body: JSON.stringify({ prefixes: [cleanKey] }),
        }
      );
      if (!res.ok) {
        throw new Error(`Supabase Storage delete failed (${res.status})`);
      }
    },
  };
}

function getSearchNeedles(handles: SubjectHandles): string[] {
  return Array.from(
    new Set(
      [
        handles.primaryValue,
        ...handles.aliases,
        handles.resolvedUserId,
      ]
        .filter((v): v is string => Boolean(v))
        .map((v) => v.toLowerCase())
    )
  );
}

function lineMatchesSubject(line: string, needles: string[]): boolean {
  const lower = line.toLowerCase();
  return needles.some((n) => lower.includes(n));
}

export class S3ObjectAdapter implements ConnectorAdapter {
  constructor(
    public readonly connectorType: Extract<
      ConnectorType,
      "R2_LOGS" | "AWS_S3" | "SUPABASE_STORAGE"
    >,
    private readonly injectedClient?: ObjectStoreClient
  ) {}

  private getClient(integration: DecryptedIntegration): ObjectStoreClient {
    if (this.injectedClient) return this.injectedClient;
    if (
      integration.connectorType === "SUPABASE_STORAGE" &&
      !integration.credentials.accessKeyId
    ) {
      return createSupabaseStorageClientWrapper(integration);
    }
    return createS3ClientWrapper(integration);
  }

  async discover(
    integration: DecryptedIntegration,
    handles: SubjectHandles
  ): Promise<DiscoveredEntity[]> {
    const client = this.getClient(integration);
    const prefix = String(integration.metadata?.prefix ?? "");
    const keys = await client.listKeys(prefix);

    if (this.connectorType === "R2_LOGS") {
      const needles = getSearchNeedles(handles);
      let matchedLines = 0;
      for (const key of keys.filter((k) => k.endsWith(".jsonl") || k.endsWith(".log"))) {
        const text = await client.getText(key);
        for (const rawLine of text.split(/\r?\n/)) {
          if (!rawLine.trim()) continue;
          if (lineMatchesSubject(rawLine, needles)) {
            try {
              const parsed = JSON.parse(rawLine) as Record<string, unknown>;
              if (!parsed.redacted) matchedLines++;
            } catch {
              matchedLines++;
            }
          }
        }
      }
      if (matchedLines === 0) return [];
      return [
        {
          entityName: "append_only_event_logs",
          dataCategory: "EMAIL_DELIVERY_LOG",
          recordCount: matchedLines,
          dependsOnEntities: handles.resolvedUserId ? ["app_users"] : [],
          legalHoldDetected: false,
          statutoryRetentionDetected: false,
        },
      ];
    }

    // AWS_S3 unstructured files (attachments / exports matched by key prefix or user_id)
    const needles = getSearchNeedles(handles);
    const matchedKeys = keys.filter((k) =>
      needles.some((n) => k.toLowerCase().includes(n))
    );
    if (matchedKeys.length === 0) return [];

    return [
      {
        entityName: "s3_user_attachments",
        dataCategory: "SUPPORT_ATTACHMENT",
        recordCount: matchedKeys.length,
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

    const client = this.getClient(integration);
    const prefix = String(integration.metadata?.prefix ?? "");
    const keys = await client.listKeys(prefix);
    const needles = getSearchNeedles(handles);

    if (this.connectorType === "R2_LOGS") {
      let redactedCount = 0;
      for (const key of keys.filter((k) => k.endsWith(".jsonl") || k.endsWith(".log"))) {
        const text = await client.getText(key);
        let modified = false;
        const nextLines = text
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0)
          .map((line) => {
            if (!lineMatchesSubject(line, needles)) return line;
            try {
              const obj = JSON.parse(line) as Record<string, unknown>;
              if (obj.redacted === true) return line;
              modified = true;
              redactedCount++;
              return JSON.stringify({
                activity_id: obj.activity_id ?? null,
                event_time: obj.event_time ?? null,
                event_type: obj.event_type ?? "REDACTED_EVENT",
                subject_hash: handles.subjectHash,
                redacted: true,
                tombstoned_at: new Date().toISOString(),
              });
            } catch {
              modified = true;
              redactedCount++;
              return JSON.stringify({
                subject_hash: handles.subjectHash,
                redacted: true,
                tombstoned_at: new Date().toISOString(),
              });
            }
          });

        if (modified) {
          await client.putText(key, nextLines.join("\n") + "\n");
        }
      }
      return {
        mutatedCount: redactedCount,
        actionApplied: "TOMBSTONED",
        summary: `Redacted and tombstoned ${redactedCount} log line(s) in R2`,
      };
    }

    // AWS_S3 unstructured files purge
    const matchedKeys = keys.filter((k) =>
      needles.some((n) => k.toLowerCase().includes(n))
    );
    for (const key of matchedKeys) {
      await client.deleteKey(key);
    }
    return {
      mutatedCount: matchedKeys.length,
      actionApplied: "ERASE",
      summary: `Deleted ${matchedKeys.length} unstructured object(s) from S3`,
    };
  }

  async verifyAbsent(
    integration: DecryptedIntegration,
    entityName: string,
    handles: SubjectHandles
  ): Promise<VerificationResult> {
    const client = this.getClient(integration);
    const prefix = String(integration.metadata?.prefix ?? "");
    const keys = await client.listKeys(prefix);
    const needles = getSearchNeedles(handles);

    if (this.connectorType === "R2_LOGS") {
      let unredacted = 0;
      for (const key of keys.filter((k) => k.endsWith(".jsonl") || k.endsWith(".log"))) {
        const text = await client.getText(key);
        for (const line of text.split(/\r?\n/)) {
          if (!line.trim()) continue;
          if (lineMatchesSubject(line, needles)) {
            unredacted++;
          }
        }
      }
      return {
        verifiedEmpty: unredacted === 0,
        residualCount: unredacted,
        failureCode: unredacted > 0 ? "R2_UNREDACTED_LOG_LINES" : undefined,
        diagnosticSummary:
          unredacted === 0
            ? `${entityName}: verified 0 unredacted PII log lines remain`
            : `${entityName}: ${unredacted} unredacted log line(s) still contain subject identifiers`,
      };
    }

    const remaining = keys.filter((k) =>
      needles.some((n) => k.toLowerCase().includes(n))
    );
    return {
      verifiedEmpty: remaining.length === 0,
      residualCount: remaining.length,
      failureCode: remaining.length > 0 ? "S3_RESIDUAL_OBJECTS" : undefined,
      diagnosticSummary:
        remaining.length === 0
          ? `${entityName}: verified 0 unstructured objects remain in S3`
          : `${entityName}: ${remaining.length} S3 object(s) still present`,
    };
  }
}
