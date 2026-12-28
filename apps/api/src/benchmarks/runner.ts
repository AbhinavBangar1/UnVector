import type {
  BenchmarkScenarioResult,
  ChaosProfile,
  ConnectorType,
} from "@unvector/shared";
import { asReadOnlyAdapter, type ConnectorAdapter } from "../connectors/types.js";
import { verifyTraceChain } from "../crypto/hash-chain.js";
import { verifySignedReceipt } from "../crypto/receipt-signer.js";
import { ConnectorHttpError } from "../connectors/hubspot.adapter.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import type { DecryptedIntegration } from "../integrations/registry.js";

function makeTestIntegration(
  id: string,
  connectorType: ConnectorType
): DecryptedIntegration {
  return {
    id,
    workspaceId: "00000000-0000-0000-0000-000000000001",
    name: `${connectorType} Target`,
    connectorType,
    endpoint: "https://benchmark.local",
    lookupKey: "email",
    defaultPolicy: "ERASE",
    credentialKeys: [],
    credentials: {},
    metadata: {},
    status: "CONNECTED",
    lastLatencyMs: 10,
    lastTestedAt: null,
    createdAt: new Date().toISOString(),
  };
}

function createScenarioHarness(scenario: ChaosProfile) {
  const email = `benchmark.${scenario.toLowerCase()}@northstar.test`;
  const invocationCounts = new Map<string, number>();
  let staleVectorPresent = scenario === "STALE_VECTOR_RESIDUAL";
  let posthogPolls = 0;

  const adapters: Record<ConnectorType, ConnectorAdapter> = {
    POSTGRES: {
      connectorType: "POSTGRES",
      async discover(_int, handles) {
        handles.resolvedUserId = "usr_bench_1";
        return [
          {
            entityName: "app_orders",
            dataCategory: "SECURITY_AUDIT_LOG",
            recordCount: 2,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: scenario === "TAX_RETENTION_AND_LEGAL_HOLD",
          },
          {
            entityName: "app_users",
            dataCategory: "USER_PROFILE",
            recordCount: 1,
            dependsOnEntities: ["app_orders"],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation(_int, entityName, action) {
        invocationCounts.set(entityName, (invocationCounts.get(entityName) ?? 0) + 1);
        return {
          mutatedCount: entityName === "app_orders" ? 2 : 1,
          actionApplied: action,
          summary: `${entityName}: ${action}`,
        };
      },
      async verifyAbsent(_int, entityName) {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: `${entityName}: verified clean`,
        };
      },
    },
    UPSTASH_VECTOR: {
      connectorType: "UPSTASH_VECTOR",
      async discover() {
        return [
          {
            entityName: "rag_chunks",
            dataCategory: "SEARCH_INDEX_ENTRY",
            recordCount: 4,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation(_int, entityName, _a, _h, ctx) {
        invocationCounts.set(entityName, (invocationCounts.get(entityName) ?? 0) + 1);
        if (ctx.chaosProfile !== "STALE_VECTOR_RESIDUAL") {
          staleVectorPresent = false;
        }
        return {
          mutatedCount: staleVectorPresent ? 3 : 4,
          actionApplied: "ERASE",
          summary: "Deleted vector chunks",
        };
      },
      async verifyAbsent() {
        if (staleVectorPresent) {
          return {
            verifiedEmpty: false,
            residualCount: 1,
            similarityScore: 0.914,
            failureCode: "STALE_VECTOR_RESIDUAL",
            diagnosticSummary: "Caught stale vector chunk vec_bench_stale (0.914)",
          };
        }
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "rag_chunks: similarity probe clean",
        };
      },
    },
    HUBSPOT_CRM: {
      connectorType: "HUBSPOT_CRM",
      async discover() {
        return [
          {
            entityName: "hubspot_contacts",
            dataCategory: "MARKETING_PROFILE",
            recordCount: 1,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation(_int, entityName, _a, _h, ctx) {
        const count = (invocationCounts.get(entityName) ?? 0) + 1;
        invocationCounts.set(entityName, count);
        if (ctx.chaosProfile === "CRM_429_AND_503_RECOVERY") {
          if (count === 1) throw new ConnectorHttpError(429, "Rate limit 429", 5);
          if (count === 2) throw new ConnectorHttpError(503, "Service unavailable 503");
        }
        return {
          mutatedCount: 1,
          actionApplied: "ERASE",
          summary: "Removed HubSpot contact",
        };
      },
      async verifyAbsent() {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "hubspot_contacts: verified clean",
        };
      },
    },
    R2_LOGS: {
      connectorType: "R2_LOGS",
      async discover() {
        return [
          {
            entityName: "append_only_event_logs",
            dataCategory: "EMAIL_DELIVERY_LOG",
            recordCount: 5,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation() {
        return {
          mutatedCount: 5,
          actionApplied: "TOMBSTONED",
          summary: "Redacted 5 JSONL log lines",
        };
      },
      async verifyAbsent() {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "append_only_event_logs: verified clean",
        };
      },
    },
    STRIPE: {
      connectorType: "STRIPE",
      async discover() {
        const hasDispute = scenario === "TAX_RETENTION_AND_LEGAL_HOLD";
        return hasDispute
          ? [
              {
                entityName: "stripe_disputes",
                dataCategory: "LEGAL_HOLD_RECORD",
                recordCount: 1,
                dependsOnEntities: [],
                legalHoldDetected: true,
                legalHoldReason: "Active Stripe chargeback dispute",
                statutoryRetentionDetected: true,
              },
            ]
          : [];
      },
      async executeMutation() {
        return {
          mutatedCount: 0,
          actionApplied: "HOLD_BLOCKED",
          summary: "Preserved open Stripe dispute",
        };
      },
      async verifyAbsent() {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "stripe_disputes: held cleanly",
        };
      },
    },
    POSTHOG: {
      connectorType: "POSTHOG",
      async discover() {
        return [
          {
            entityName: "posthog_persons",
            dataCategory: "ANALYTICS_PROFILE",
            recordCount: 1,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation() {
        return {
          mutatedCount: 1,
          actionApplied: "ERASE",
          summary: "Queued PostHog async deletion (202)",
          asyncPollToken: "posthog:bench_1",
        };
      },
      async verifyAbsent(_int, _entity, _h, options) {
        if (scenario === "POSTHOG_ASYNC_POLLING") {
          posthogPolls++;
          if ((options?.pollAttempt ?? posthogPolls) < 2) {
            return {
              verifiedEmpty: false,
              asyncPending: true,
              residualCount: 1,
              failureCode: "POSTHOG_ASYNC_PENDING",
              diagnosticSummary: "PostHog async worker pending on poll #1",
            };
          }
        }
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "posthog_persons: async deletion verified absent",
        };
      },
    },
    AWS_S3: {
      connectorType: "AWS_S3",
      async discover() {
        return [
          {
            entityName: "s3_user_attachments",
            dataCategory: "SUPPORT_ATTACHMENT",
            recordCount: 2,
            dependsOnEntities: [],
            legalHoldDetected: false,
            statutoryRetentionDetected: false,
          },
        ];
      },
      async executeMutation() {
        return {
          mutatedCount: 2,
          actionApplied: "ERASE",
          summary: "Deleted 2 S3 attachments",
        };
      },
      async verifyAbsent() {
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "s3_user_attachments: verified clean",
        };
      },
    },
    SUPABASE_STORAGE: {
      connectorType: "SUPABASE_STORAGE",
      async discover() {
        return [];
      },
      async executeMutation() {
        return { mutatedCount: 0, actionApplied: "ERASE", summary: "Noop" };
      },
      async verifyAbsent() {
        return { verifiedEmpty: true, residualCount: 0, diagnosticSummary: "clean" };
      },
    },
    CUSTOM_WEBHOOK: {
      connectorType: "CUSTOM_WEBHOOK",
      async discover() {
        return [];
      },
      async executeMutation() {
        return { mutatedCount: 0, actionApplied: "ERASE", summary: "Noop" };
      },
      async verifyAbsent() {
        return { verifiedEmpty: true, residualCount: 0, diagnosticSummary: "clean" };
      },
    },
  };

  const integrations: DecryptedIntegration[] = [
    makeTestIntegration("10000000-0000-0000-0000-000000000001", "POSTGRES"),
    makeTestIntegration("10000000-0000-0000-0000-000000000002", "UPSTASH_VECTOR"),
    makeTestIntegration("10000000-0000-0000-0000-000000000003", "HUBSPOT_CRM"),
    makeTestIntegration("10000000-0000-0000-0000-000000000004", "R2_LOGS"),
    makeTestIntegration("10000000-0000-0000-0000-000000000005", "STRIPE"),
    makeTestIntegration("10000000-0000-0000-0000-000000000006", "POSTHOG"),
    makeTestIntegration("10000000-0000-0000-0000-000000000007", "AWS_S3"),
  ];

  return { email, adapters, integrations, invocationCounts };
}

export async function runAllBenchmarks(): Promise<{
  allPassed: boolean;
  totalDurationMs: number;
  results: BenchmarkScenarioResult[];
}> {
  const suiteStart = Date.now();
  const scenarios: ChaosProfile[] = [
    "NONE",
    "CRM_429_AND_503_RECOVERY",
    "STALE_VECTOR_RESIDUAL",
    "TAX_RETENTION_AND_LEGAL_HOLD",
    "POSTHOG_ASYNC_POLLING",
  ];

  const results: BenchmarkScenarioResult[] = [];

  for (const scenario of scenarios) {
    const start = Date.now();
    const { email, adapters, integrations } = createScenarioHarness(scenario);
    const ledger = new InMemoryLedgerStore();

    const orchestrator = new ErasureOrchestrator({
      ledger,
      loadIntegrations: async () => integrations,
      loadRules: async () => [],
      aliasLookup: async () => ({ resolvedUserId: "usr_bench_1", aliases: [] }),
      getReadOnlyAdapter: (t) => asReadOnlyAdapter(adapters[t]),
      getWriteAdapter: (t) => adapters[t],
      retryOptions: { sleepFn: async () => {} },
      maxVerifyPolls: 2,
      pollDelayMs: 5,
    });

    let snap = await orchestrator.startJob({
      subjectIdentifier: email,
      identifierType: "EMAIL",
      chaosProfile: scenario,
    });

    let expectedOutcomeMatched = false;

    if (scenario === "TAX_RETENTION_AND_LEGAL_HOLD") {
      const pausedAtGate = snap.job.state === "POLICY_GATED";
      snap = await orchestrator.approveAndResumeJob({
        jobId: snap.job.id,
        approverIdentifier: "dpo@acme.io",
      });
      const heldNode = snap.nodes.find((n) => n.storeType === "STRIPE");
      expectedOutcomeMatched =
        pausedAtGate &&
        snap.job.state === "CERTIFIED" &&
        heldNode?.status === "HELD";
    } else if (scenario === "STALE_VECTOR_RESIDUAL") {
      const caughtQuarantine =
        snap.job.state === "QUARANTINED" && snap.receipt === null;
      const vecNode = snap.nodes.find((n) => n.storeType === "UPSTASH_VECTOR")!;
      snap = await orchestrator.retryNodeAndVerify({
        jobId: snap.job.id,
        nodeId: vecNode.id,
        resolutionNote: "Forced vector cache purge in benchmark",
        overrideChaos: true,
      });
      expectedOutcomeMatched =
        caughtQuarantine &&
        snap.job.state === "CERTIFIED" &&
        snap.receipt !== null;
    } else if (scenario === "CRM_429_AND_503_RECOVERY") {
      const hsNode = snap.nodes.find((n) => n.storeType === "HUBSPOT_CRM");
      expectedOutcomeMatched =
        snap.job.state === "CERTIFIED" && (hsNode?.retryCount ?? 0) >= 2;
    } else {
      expectedOutcomeMatched = snap.job.state === "CERTIFIED";
    }

    const serialized = JSON.stringify(snap);
    const zeroPiiInLogs =
      !serialized.includes(email) && !serialized.includes("usr_bench_1");
    const chain = verifyTraceChain(snap.traces);
    const receiptValid = snap.receipt ? verifySignedReceipt(snap.receipt) : false;
    const hashChainValid = chain.valid && receiptValid;
    const idempotencyKeys = snap.nodes.map((n) => n.idempotencyKey);
    const idempotencyMaintained =
      new Set(idempotencyKeys).size === idempotencyKeys.length &&
      idempotencyKeys.every((k) => k === `${snap.job.id}:${k.split(":")[1]}`);

    const passed =
      zeroPiiInLogs &&
      idempotencyMaintained &&
      hashChainValid &&
      expectedOutcomeMatched;

    results.push({
      scenario,
      jobId: snap.job.id,
      finalState: snap.job.state,
      passed,
      latencyMs: Date.now() - start,
      assertions: {
        zeroPiiInLogs,
        idempotencyMaintained,
        hashChainValid,
        expectedOutcomeMatched,
      },
      notes: `${snap.nodes.length} targets, ${snap.traces.length} trace links verified`,
    });
  }

  return {
    allPassed: results.every((r) => r.passed),
    totalDurationMs: Date.now() - suiteStart,
    results,
  };
}
