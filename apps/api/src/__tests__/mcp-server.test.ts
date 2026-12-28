import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createUnVectorMcpServer } from "../mcp/unvector-mcp.js";
import { createApp } from "../app.js";
import { env } from "../config/env.js";
import type { ConnectorAdapter } from "../connectors/types.js";
import { asReadOnlyAdapter } from "../connectors/types.js";
import { InMemoryLedgerStore } from "../engine/ledger-store.js";
import { ErasureOrchestrator } from "../engine/orchestrator.js";
import { DEFAULT_WORKSPACE_ID, type DecryptedIntegration } from "../integrations/registry.js";

describe("UnVector MCP Server (mcp/server.ts)", () => {
  it("exposes 4 human-gated tools, tags origin='MCP', and enforces 409 lock until resolved", async () => {
    let failVector = true;
    const ledger = new InMemoryLedgerStore();

    const vectorAdapter: ConnectorAdapter = {
      connectorType: "UPSTASH_VECTOR",
      async discover() {
        return [
          {
            entityName: "rag_chunks",
            dataCategory: "SEARCH_INDEX_ENTRY",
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
          summary: "Vector delete acknowledged",
        };
      },
      async verifyAbsent() {
        if (failVector) {
          return {
            verifiedEmpty: false,
            residualCount: 1,
            similarityScore: 0.914,
            diagnosticSummary: "Residual chunk_03 detected",
          };
        }
        return {
          verifiedEmpty: true,
          residualCount: 0,
          diagnosticSummary: "rag_chunks: verified empty",
        };
      },
    };

    const integrations: DecryptedIntegration[] = [
      {
        id: "66666666-6666-6666-6666-666666666666",
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: "Upstash Vector",
        connectorType: "UPSTASH_VECTOR",
        endpoint: "https://vector.upstash.io",
        lookupKey: "subject_hash",
        defaultPolicy: "ERASE",
        credentialKeys: [],
        credentials: {},
        metadata: {},
        status: "CONNECTED",
        lastLatencyMs: 10,
        lastTestedAt: null,
        createdAt: new Date().toISOString(),
      },
    ];

    const orchestrator = new ErasureOrchestrator({
      ledger,
      loadIntegrations: async () => integrations,
      getReadOnlyAdapter: () => asReadOnlyAdapter(vectorAdapter),
      getWriteAdapter: () => vectorAdapter,
      pollDelayMs: 1,
    });
    const app = createApp({ ledger, orchestrator });

    const mcpServer = createUnVectorMcpServer(async (endpointPath, init) => {
      const method = (init?.method ?? "GET").toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;

      let req =
        method === "POST"
          ? request(app).post(endpointPath).send(body)
          : request(app).get(endpointPath);

      req = req.set("Authorization", `Bearer ${env.UNVECTOR_API_KEY}`);
      for (const [k, v] of Object.entries(headers)) {
        req = req.set(k, v);
      }

      const res = await req;
      return {
        ok: res.status >= 200 && res.status < 300,
        status: res.status,
        data: (res.body ?? {}) as Record<string, unknown>,
      };
    });

    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);

    const client = new Client({ name: "vitest-mcp-client", version: "1.0.0" });
    await client.connect(clientTransport);

    // 1. Verify exact 4 scoped tools (no approve/purge bypasses)
    const listed = await client.listTools();
    const names = listed.tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "unvector_get_job_status",
      "unvector_request_erasure",
      "unvector_scan_preview",
      "unvector_verify_receipt",
    ]);

    // 2. Scan preview (zero PII, zero mutations)
    const previewRes = await client.callTool({
      name: "unvector_scan_preview",
      arguments: {
        identifier_type: "EMAIL",
        identifier: "mcp.agent.user@example.test",
      },
    });
    const previewPayload = JSON.parse(
      (previewRes.content as Array<{ text: string }>)[0].text
    );
    expect(previewPayload.preview).toBe(true);
    expect(previewPayload.discovered_count).toBe(2);
    expect(JSON.stringify(previewPayload)).not.toContain("mcp.agent.user@example.test");

    // 3. Trigger erasure -> origin="MCP", FAILED_CHECK due to vector residual
    const execRes = await client.callTool({
      name: "unvector_request_erasure",
      arguments: {
        identifier_type: "EMAIL",
        identifier: "mcp.agent.user@example.test",
      },
    });
    const execPayload = JSON.parse(
      (execRes.content as Array<{ text: string }>)[0].text
    );
    expect(execPayload.origin).toBe("MCP");
    expect(execPayload.status).toBe("FAILED_CHECK");

    // 4. Poll status -> sees quarantined chunk_03
    const statusRes = await client.callTool({
      name: "unvector_get_job_status",
      arguments: { job_id: execPayload.job_id },
    });
    const statusPayload = JSON.parse(
      (statusRes.content as Array<{ text: string }>)[0].text
    );
    expect(statusPayload.quarantined_items).toHaveLength(1);
    const nodeId = statusPayload.quarantined_items[0].node_id;

    // 5. Verify receipt while locked -> structured refusal
    const lockedRes = await client.callTool({
      name: "unvector_verify_receipt",
      arguments: { job_id: execPayload.job_id },
    });
    const lockedPayload = JSON.parse(
      (lockedRes.content as Array<{ text: string }>)[0].text
    );
    expect(lockedPayload.locked).toBe(true);
    expect(lockedPayload.error).toBe("CERTIFICATE_LOCKED");

    // 6. Operator resolves in console -> MCP receipt verification succeeds
    failVector = false;
    await request(app)
      .post(`/api/jobs/${execPayload.job_id}/retry/${nodeId}`)
      .send({ resolutionNote: "Compacted", overrideChaos: true });

    const verifiedRes = await client.callTool({
      name: "unvector_verify_receipt",
      arguments: { job_id: execPayload.job_id },
    });
    const verifiedPayload = JSON.parse(
      (verifiedRes.content as Array<{ text: string }>)[0].text
    );
    expect(verifiedPayload.locked).toBe(false);
    expect(verifiedPayload.chain_valid).toBe(true);
    expect(verifiedPayload.signature_valid).toBe(true);

    await client.close();
    await mcpServer.close();
  });
});
