import type { ConnectorType } from "@unvector/shared";
import { HubSpotAdapter } from "./hubspot.adapter.js";
import { PostHogAdapter } from "./posthog.adapter.js";
import { PostgresAdapter } from "./postgres.adapter.js";
import { S3ObjectAdapter } from "./s3-object.adapter.js";
import { StripeAdapter } from "./stripe.adapter.js";
import { asReadOnlyAdapter, type ConnectorAdapter, type ReadOnlyAdapter } from "./types.js";
import { UpstashVectorAdapter } from "./upstash-vector.adapter.js";
import { WebhookAdapter } from "./webhook.adapter.js";

const ADAPTER_MAP: Record<ConnectorType, ConnectorAdapter> = {
  POSTGRES: new PostgresAdapter(),
  UPSTASH_VECTOR: new UpstashVectorAdapter(),
  HUBSPOT_CRM: new HubSpotAdapter(),
  R2_LOGS: new S3ObjectAdapter("R2_LOGS"),
  AWS_S3: new S3ObjectAdapter("AWS_S3"),
  SUPABASE_STORAGE: new S3ObjectAdapter("SUPABASE_STORAGE"),
  STRIPE: new StripeAdapter(),
  POSTHOG: new PostHogAdapter(),
  CUSTOM_WEBHOOK: new WebhookAdapter(),
};

export function getWriteScopedAdapter(type: ConnectorType): ConnectorAdapter {
  return ADAPTER_MAP[type];
}

export function getReadOnlyAdapter(type: ConnectorType): ReadOnlyAdapter {
  return asReadOnlyAdapter(ADAPTER_MAP[type]);
}

export * from "./types.js";
