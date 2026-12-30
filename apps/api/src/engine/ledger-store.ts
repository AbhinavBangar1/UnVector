import type {
  AgentTrace,
  ChaosProfile,
  ConnectorType,
  DagNode,
  IdentifierType,
  JobOrigin,
  JobState,
  Jurisdiction,
  QuarantineItem,
  SignedReceipt,
} from "@unvector/shared";
import { orderTracesByChain } from "../crypto/hash-chain.js";
import { getPool, withTransaction } from "../db/pool.js";

export interface JobRecord {
  id: string;
  workspaceId: string;
  subjectHash: string;
  identifierType: IdentifierType;
  jurisdiction: Jurisdiction;
  chaosProfile: ChaosProfile;
  state: JobState;
  discoveredCount: number;
  hitlApprovedByHash: string | null;
  origin?: JobOrigin;
  requestIdempotencyKey?: string | null;
  webhookUrl?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface JobSnapshot {
  job: JobRecord;
  nodes: DagNode[];
  traces: AgentTrace[];
  quarantineItems: QuarantineItem[];
  receipt: SignedReceipt | null;
}

export interface LedgerStore {
  createJob(job: JobRecord): Promise<void>;
  updateJobState(
    jobId: string,
    state: JobState,
    extra?: { discoveredCount?: number; hitlApprovedByHash?: string | null }
  ): Promise<void>;
  upsertNodes(nodes: DagNode[]): Promise<void>;
  appendTraces(traces: AgentTrace[]): Promise<void>;
  upsertQuarantineItems(items: QuarantineItem[]): Promise<void>;
  resolveQuarantineItem(
    jobId: string,
    nodeId: string,
    resolutionNote: string
  ): Promise<void>;
  saveReceipt(receipt: SignedReceipt): Promise<void>;
  saveWebhookGuard(params: {
    workspaceId: string;
    subjectHash: string;
    storeType: ConnectorType;
    externalIdHash: string;
  }): Promise<void>;
  isWebhookGuarded(
    workspaceId: string,
    storeType: ConnectorType,
    externalIdHash: string
  ): Promise<boolean>;
  getJobSnapshot(jobId: string): Promise<JobSnapshot | null>;
  findJobByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string
  ): Promise<JobSnapshot | null>;
  listJobs(workspaceId: string): Promise<JobRecord[]>;
  resetWorkspace(workspaceId: string): Promise<{ deletedJobs: number }>;
}

export class InMemoryLedgerStore implements LedgerStore {
  private readonly jobs = new Map<string, JobRecord>();
  private readonly nodes = new Map<string, DagNode[]>();
  private readonly traces = new Map<string, AgentTrace[]>();
  private readonly quarantine = new Map<string, QuarantineItem[]>();
  private readonly receipts = new Map<string, SignedReceipt>();
  private readonly guards = new Set<string>();

  async createJob(job: JobRecord): Promise<void> {
    this.jobs.set(job.id, {
      ...job,
      origin: job.origin ?? "UI",
      requestIdempotencyKey: job.requestIdempotencyKey ?? null,
      webhookUrl: job.webhookUrl ?? null,
    });
  }

  async updateJobState(
    jobId: string,
    state: JobState,
    extra?: { discoveredCount?: number; hitlApprovedByHash?: string | null }
  ): Promise<void> {
    const existing = this.jobs.get(jobId);
    if (!existing) throw new Error(`Job ${jobId} not found`);
    existing.state = state;
    if (extra?.discoveredCount !== undefined) {
      existing.discoveredCount = extra.discoveredCount;
    }
    if (extra?.hitlApprovedByHash !== undefined) {
      existing.hitlApprovedByHash = extra.hitlApprovedByHash;
    }
    existing.updatedAt = new Date().toISOString();
  }

  async upsertNodes(nodes: DagNode[]): Promise<void> {
    if (nodes.length === 0) return;
    const jobId = nodes[0].jobId;
    const current = this.nodes.get(jobId) ?? [];
    const byId = new Map(current.map((n) => [n.id, n]));
    for (const n of nodes) byId.set(n.id, { ...n });
    this.nodes.set(jobId, Array.from(byId.values()));
  }

  async appendTraces(traces: AgentTrace[]): Promise<void> {
    if (traces.length === 0) return;
    const jobId = traces[0].jobId;
    const current = this.traces.get(jobId) ?? [];
    this.traces.set(jobId, [...current, ...traces]);
  }

  async upsertQuarantineItems(items: QuarantineItem[]): Promise<void> {
    if (items.length === 0) return;
    const jobId = items[0].jobId;
    const current = this.quarantine.get(jobId) ?? [];
    const byId = new Map(current.map((q) => [q.id, q]));
    for (const q of items) byId.set(q.id, { ...q });
    this.quarantine.set(jobId, Array.from(byId.values()));
  }

  async resolveQuarantineItem(
    jobId: string,
    nodeId: string,
    resolutionNote: string
  ): Promise<void> {
    const current = this.quarantine.get(jobId) ?? [];
    const now = new Date().toISOString();
    for (const q of current) {
      if (q.nodeId === nodeId && !q.resolvedAt) {
        q.resolutionNote = resolutionNote;
        q.resolvedAt = now;
      }
    }
  }

  async saveReceipt(receipt: SignedReceipt): Promise<void> {
    this.receipts.set(receipt.jobId, { ...receipt });
  }

  async saveWebhookGuard(params: {
    workspaceId: string;
    subjectHash: string;
    storeType: ConnectorType;
    externalIdHash: string;
  }): Promise<void> {
    this.guards.add(
      `${params.workspaceId}:${params.storeType}:${params.externalIdHash}`
    );
  }

  async isWebhookGuarded(
    workspaceId: string,
    storeType: ConnectorType,
    externalIdHash: string
  ): Promise<boolean> {
    return this.guards.has(`${workspaceId}:${storeType}:${externalIdHash}`);
  }

  async getJobSnapshot(jobId: string): Promise<JobSnapshot | null> {
    const job = this.jobs.get(jobId);
    if (!job) return null;
    return {
      job: { ...job },
      nodes: (this.nodes.get(jobId) ?? []).map((n) => ({ ...n })),
      traces: (this.traces.get(jobId) ?? []).map((t) => ({ ...t })),
      quarantineItems: (this.quarantine.get(jobId) ?? []).map((q) => ({ ...q })),
      receipt: this.receipts.get(jobId) ?? null,
    };
  }

  async findJobByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string
  ): Promise<JobSnapshot | null> {
    for (const job of this.jobs.values()) {
      if (
        job.workspaceId === workspaceId &&
        job.requestIdempotencyKey === idempotencyKey
      ) {
        return this.getJobSnapshot(job.id);
      }
    }
    return null;
  }

  async listJobs(workspaceId: string): Promise<JobRecord[]> {
    return Array.from(this.jobs.values())
      .filter((j) => j.workspaceId === workspaceId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async resetWorkspace(workspaceId: string): Promise<{ deletedJobs: number }> {
    let deletedJobs = 0;
    for (const [id, job] of this.jobs.entries()) {
      if (job.workspaceId === workspaceId) {
        this.jobs.delete(id);
        this.nodes.delete(id);
        this.traces.delete(id);
        this.quarantine.delete(id);
        this.receipts.delete(id);
        deletedJobs += 1;
      }
    }
    for (const key of Array.from(this.guards.values())) {
      if (key.startsWith(`${workspaceId}:`)) {
        this.guards.delete(key);
      }
    }
    return { deletedJobs };
  }
}

export class PostgresLedgerStore implements LedgerStore {
  async createJob(job: JobRecord): Promise<void> {
    await getPool().query(
      `INSERT INTO erasure_jobs (
        id, workspace_id, subject_hash, identifier_type, jurisdiction,
        chaos_profile, state, discovered_count, hitl_approved_by_hash,
        origin, request_idempotency_key, webhook_url,
        created_at, updated_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [
        job.id,
        job.workspaceId,
        job.subjectHash,
        job.identifierType,
        job.jurisdiction,
        job.chaosProfile,
        job.state,
        job.discoveredCount,
        job.hitlApprovedByHash,
        job.origin ?? "UI",
        job.requestIdempotencyKey ?? null,
        job.webhookUrl ?? null,
        job.createdAt,
        job.updatedAt,
      ]
    );
  }

  async updateJobState(
    jobId: string,
    state: JobState,
    extra?: { discoveredCount?: number; hitlApprovedByHash?: string | null }
  ): Promise<void> {
    await getPool().query(
      `UPDATE erasure_jobs SET
        state = $2,
        discovered_count = COALESCE($3, discovered_count),
        hitl_approved_by_hash = COALESCE($4, hitl_approved_by_hash),
        updated_at = NOW()
       WHERE id = $1`,
      [
        jobId,
        state,
        extra?.discoveredCount ?? null,
        extra?.hitlApprovedByHash ?? null,
      ]
    );
  }

  async upsertNodes(nodes: DagNode[]): Promise<void> {
    if (nodes.length === 0) return;
    await withTransaction(async (client) => {
      for (const n of nodes) {
        await client.query(
          `INSERT INTO target_nodes (
            id, job_id, integration_id, store_type, entity_name, data_category,
            record_count, depends_on_json, policy_action, policy_reason, status,
            idempotency_key, retry_count, requires_approval, approved_by_hash, latency_ms
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10,$11,$12,$13,$14,$15,$16)
          ON CONFLICT (idempotency_key) DO UPDATE SET
            policy_action = EXCLUDED.policy_action,
            policy_reason = EXCLUDED.policy_reason,
            status = EXCLUDED.status,
            retry_count = EXCLUDED.retry_count,
            requires_approval = EXCLUDED.requires_approval,
            approved_by_hash = EXCLUDED.approved_by_hash,
            latency_ms = EXCLUDED.latency_ms,
            updated_at = NOW()`,
          [
            n.id,
            n.jobId,
            n.integrationId,
            n.storeType,
            n.entityName,
            "USER_PROFILE",
            n.recordCount,
            JSON.stringify(n.dependsOn),
            n.policyAction,
            n.policyReason,
            n.status,
            n.idempotencyKey,
            n.retryCount,
            n.requiresApproval,
            n.approvedByHash,
            n.latencyMs,
          ]
        );
      }
    });
  }

  async appendTraces(traces: AgentTrace[]): Promise<void> {
    if (traces.length === 0) return;
    await withTransaction(async (client) => {
      for (const t of traces) {
        await client.query(
          `INSERT INTO agent_traces (
            id, job_id, node_id, agent_role, tool_scope, attempt_id, summary,
            input_hash, output_hash, latency_ms, prev_trace_hash, trace_hash, created_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            t.id,
            t.jobId,
            t.nodeId,
            t.agentRole,
            t.toolScope,
            t.attemptId,
            t.summary,
            t.inputHash,
            t.outputHash,
            t.latencyMs,
            t.prevTraceHash,
            t.traceHash,
            t.createdAt,
          ]
        );
      }
    });
  }

  async upsertQuarantineItems(items: QuarantineItem[]): Promise<void> {
    if (items.length === 0) return;
    await withTransaction(async (client) => {
      for (const q of items) {
        await client.query(
          `INSERT INTO quarantine_items (
            id, job_id, node_id, store_type, entity_name, failure_code,
            diagnostic_summary, residual_count, similarity_score, resolution_note, resolved_at
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
          [
            q.id,
            q.jobId,
            q.nodeId,
            q.storeType,
            q.entityName,
            q.failureCode,
            q.diagnosticSummary,
            q.residualCount,
            q.similarityScore,
            q.resolutionNote,
            q.resolvedAt,
          ]
        );
      }
    });
  }

  async resolveQuarantineItem(
    jobId: string,
    nodeId: string,
    resolutionNote: string
  ): Promise<void> {
    await getPool().query(
      `UPDATE quarantine_items
       SET resolution_note = $3, resolved_at = NOW()
       WHERE job_id = $1 AND node_id = $2 AND resolved_at IS NULL`,
      [jobId, nodeId, resolutionNote]
    );
  }

  async saveReceipt(receipt: SignedReceipt): Promise<void> {
    await getPool().query(
      `INSERT INTO signed_receipts (
        id, job_id, subject_hash, merkle_root, signature_ed25519,
        public_key_id, public_key_pem, payload_json, zero_pii_verified, issued_at
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9,$10)
      ON CONFLICT (job_id) DO UPDATE SET
        merkle_root = EXCLUDED.merkle_root,
        signature_ed25519 = EXCLUDED.signature_ed25519,
        payload_json = EXCLUDED.payload_json,
        issued_at = EXCLUDED.issued_at`,
      [
        receipt.id,
        receipt.jobId,
        receipt.subjectHash,
        receipt.merkleRoot,
        receipt.signatureEd25519,
        receipt.publicKeyId,
        receipt.publicKeyPem,
        JSON.stringify(receipt),
        receipt.zeroPiiVerified,
        receipt.issuedAt,
      ]
    );
  }

  async saveWebhookGuard(params: {
    workspaceId: string;
    subjectHash: string;
    storeType: ConnectorType;
    externalIdHash: string;
  }): Promise<void> {
    await getPool().query(
      `INSERT INTO webhook_erasure_guards (
        workspace_id, subject_hash, store_type, external_id_hash, guarded_until
      ) VALUES ($1, $2, $3, $4, NOW() + INTERVAL '90 days')
      ON CONFLICT (workspace_id, store_type, external_id_hash) DO NOTHING`,
      [
        params.workspaceId,
        params.subjectHash,
        params.storeType,
        params.externalIdHash,
      ]
    );
  }

  async isWebhookGuarded(
    workspaceId: string,
    storeType: ConnectorType,
    externalIdHash: string
  ): Promise<boolean> {
    const res = await getPool().query<{ id: string }>(
      `UPDATE webhook_erasure_guards
       SET blocked_repopulations = blocked_repopulations + 1
       WHERE workspace_id = $1 AND store_type = $2 AND external_id_hash = $3 AND guarded_until > NOW()
       RETURNING id`,
      [workspaceId, storeType, externalIdHash]
    );
    return res.rows.length > 0;
  }

  async getJobSnapshot(jobId: string): Promise<JobSnapshot | null> {
    const pool = getPool();
    const jobRes = await pool.query<{
      id: string;
      workspace_id: string;
      subject_hash: string;
      identifier_type: IdentifierType;
      jurisdiction: Jurisdiction;
      chaos_profile: ChaosProfile;
      state: JobState;
      discovered_count: number;
      hitl_approved_by_hash: string | null;
      origin?: JobOrigin;
      request_idempotency_key?: string | null;
      webhook_url?: string | null;
      created_at: string;
      updated_at: string;
    }>(`SELECT * FROM erasure_jobs WHERE id = $1`, [jobId]);

    if (jobRes.rows.length === 0) return null;
    const j = jobRes.rows[0];

    const [nodeRes, traceRes, quarRes, recRes] = await Promise.all([
      pool.query<{
        id: string;
        job_id: string;
        integration_id: string | null;
        store_type: ConnectorType;
        entity_name: string;
        record_count: number;
        depends_on_json: string[];
        policy_action: DagNode["policyAction"];
        policy_reason: string;
        status: DagNode["status"];
        idempotency_key: string;
        retry_count: number;
        requires_approval: boolean;
        approved_by_hash: string | null;
        latency_ms: number;
      }>(`SELECT * FROM target_nodes WHERE job_id = $1 ORDER BY entity_name ASC`, [
        jobId,
      ]),
      pool.query<{
        id: string;
        job_id: string;
        node_id: string | null;
        agent_role: AgentTrace["agentRole"];
        tool_scope: AgentTrace["toolScope"];
        attempt_id: string;
        summary: string;
        input_hash: string;
        output_hash: string;
        latency_ms: number;
        prev_trace_hash: string;
        trace_hash: string;
        created_at: string;
      }>(`SELECT * FROM agent_traces WHERE job_id = $1 ORDER BY created_at ASC`, [
        jobId,
      ]),
      pool.query<{
        id: string;
        job_id: string;
        node_id: string;
        store_type: ConnectorType;
        entity_name: string;
        failure_code: string;
        diagnostic_summary: string;
        residual_count: number;
        similarity_score: number | null;
        resolution_note: string | null;
        resolved_at: string | null;
      }>(`SELECT * FROM quarantine_items WHERE job_id = $1 ORDER BY created_at ASC`, [
        jobId,
      ]),
      pool.query<{ payload_json: SignedReceipt }>(
        `SELECT payload_json FROM signed_receipts WHERE job_id = $1`,
        [jobId]
      ),
    ]);

    return {
      job: {
        id: j.id,
        workspaceId: j.workspace_id,
        subjectHash: j.subject_hash,
        identifierType: j.identifier_type,
        jurisdiction: j.jurisdiction,
        chaosProfile: j.chaos_profile,
        state: j.state,
        discoveredCount: j.discovered_count,
        hitlApprovedByHash: j.hitl_approved_by_hash,
        origin: j.origin ?? "UI",
        requestIdempotencyKey: j.request_idempotency_key ?? null,
        webhookUrl: j.webhook_url ?? null,
        createdAt: new Date(j.created_at).toISOString(),
        updatedAt: new Date(j.updated_at).toISOString(),
      },
      nodes: nodeRes.rows.map((n) => ({
        id: n.id,
        jobId: n.job_id,
        integrationId: n.integration_id,
        storeType: n.store_type,
        entityName: n.entity_name,
        recordCount: n.record_count,
        dependsOn: n.depends_on_json ?? [],
        policyAction: n.policy_action,
        policyReason: n.policy_reason,
        status: n.status,
        idempotencyKey: n.idempotency_key,
        retryCount: n.retry_count,
        requiresApproval: n.requires_approval,
        approvedByHash: n.approved_by_hash,
        latencyMs: n.latency_ms,
      })),
      traces: orderTracesByChain(
        traceRes.rows.map((t) => ({
          id: t.id,
          jobId: t.job_id,
          nodeId: t.node_id,
          agentRole: t.agent_role,
          toolScope: t.tool_scope,
          attemptId: t.attempt_id,
          summary: t.summary,
          inputHash: t.input_hash,
          outputHash: t.output_hash,
          latencyMs: t.latency_ms,
          prevTraceHash: t.prev_trace_hash,
          traceHash: t.trace_hash,
          createdAt: new Date(t.created_at).toISOString(),
        }))
      ),
      quarantineItems: quarRes.rows.map((q) => ({
        id: q.id,
        jobId: q.job_id,
        nodeId: q.node_id,
        storeType: q.store_type,
        entityName: q.entity_name,
        failureCode: q.failure_code,
        diagnosticSummary: q.diagnostic_summary,
        residualCount: q.residual_count,
        similarityScore: q.similarity_score,
        resolutionNote: q.resolution_note,
        resolvedAt: q.resolved_at ? new Date(q.resolved_at).toISOString() : null,
      })),
      receipt: recRes.rows[0]?.payload_json ?? null,
    };
  }

  async findJobByIdempotencyKey(
    workspaceId: string,
    idempotencyKey: string
  ): Promise<JobSnapshot | null> {
    const { rows } = await getPool().query<{ id: string }>(
      `SELECT id FROM erasure_jobs
       WHERE workspace_id = $1 AND request_idempotency_key = $2
       LIMIT 1`,
      [workspaceId, idempotencyKey]
    );
    if (rows.length === 0) return null;
    return this.getJobSnapshot(rows[0].id);
  }

  async listJobs(workspaceId: string): Promise<JobRecord[]> {
    const { rows } = await getPool().query<{
      id: string;
      workspace_id: string;
      subject_hash: string;
      identifier_type: IdentifierType;
      jurisdiction: Jurisdiction;
      chaos_profile: ChaosProfile;
      state: JobState;
      discovered_count: number;
      hitl_approved_by_hash: string | null;
      origin?: JobOrigin;
      request_idempotency_key?: string | null;
      webhook_url?: string | null;
      created_at: string;
      updated_at: string;
    }>(
      `SELECT * FROM erasure_jobs WHERE workspace_id = $1 ORDER BY created_at DESC LIMIT 100`,
      [workspaceId]
    );
    return rows.map((j) => ({
      id: j.id,
      workspaceId: j.workspace_id,
      subjectHash: j.subject_hash,
      identifierType: j.identifier_type,
      jurisdiction: j.jurisdiction,
      chaosProfile: j.chaos_profile,
      state: j.state,
      discoveredCount: j.discovered_count,
      hitlApprovedByHash: j.hitl_approved_by_hash,
      origin: j.origin ?? "UI",
      requestIdempotencyKey: j.request_idempotency_key ?? null,
      webhookUrl: j.webhook_url ?? null,
      createdAt: new Date(j.created_at).toISOString(),
      updatedAt: new Date(j.updated_at).toISOString(),
    }));
  }

  async resetWorkspace(workspaceId: string): Promise<{ deletedJobs: number }> {
    return withTransaction(async (client) => {
      await client.query(
        "DELETE FROM webhook_erasure_guards WHERE workspace_id = $1",
        [workspaceId]
      );
      const res = await client.query(
        "DELETE FROM erasure_jobs WHERE workspace_id = $1",
        [workspaceId]
      );
      return { deletedJobs: res.rowCount ?? 0 };
    });
  }
}
