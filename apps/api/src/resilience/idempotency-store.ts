import { sha256Hex } from "../crypto/subject-hasher.js";
import { getPool } from "../db/pool.js";

export function makeIdempotencyKey(jobId: string, nodeId: string): string {
  return `${jobId}:${nodeId}`;
}

export function makeAttemptId(
  jobId: string,
  nodeId: string,
  attempt: number
): string {
  return `${jobId}:${nodeId}:attempt_${attempt}`;
}

export interface IdempotencyRecord {
  idempotencyKey: string;
  jobId: string;
  nodeId: string;
  responseHash: string;
  completedAt: string;
}

export interface IdempotencyStore {
  get(key: string): Promise<IdempotencyRecord | null>;
  save(record: Omit<IdempotencyRecord, "completedAt">): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly records = new Map<string, IdempotencyRecord>();

  async get(key: string): Promise<IdempotencyRecord | null> {
    return this.records.get(key) ?? null;
  }

  async save(record: Omit<IdempotencyRecord, "completedAt">): Promise<void> {
    if (!this.records.has(record.idempotencyKey)) {
      this.records.set(record.idempotencyKey, {
        ...record,
        completedAt: new Date().toISOString(),
      });
    }
  }
}

export class PostgresIdempotencyStore implements IdempotencyStore {
  async get(key: string): Promise<IdempotencyRecord | null> {
    const { rows } = await getPool().query<{
      idempotency_key: string;
      job_id: string;
      node_id: string;
      response_hash: string;
      completed_at: string;
    }>(
      `SELECT idempotency_key, job_id, node_id, response_hash, completed_at
       FROM idempotency_records WHERE idempotency_key = $1`,
      [key]
    );
    if (rows.length === 0) return null;
    const r = rows[0];
    return {
      idempotencyKey: r.idempotency_key,
      jobId: r.job_id,
      nodeId: r.node_id,
      responseHash: r.response_hash,
      completedAt: r.completed_at,
    };
  }

  async save(record: Omit<IdempotencyRecord, "completedAt">): Promise<void> {
    await getPool().query(
      `INSERT INTO idempotency_records (idempotency_key, job_id, node_id, response_hash)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (idempotency_key) DO NOTHING`,
      [record.idempotencyKey, record.jobId, record.nodeId, record.responseHash]
    );
  }
}

export async function runIdempotent<T>(
  store: IdempotencyStore,
  params: { jobId: string; nodeId: string; idempotencyKey: string },
  fn: () => Promise<T>
): Promise<{ deduplicated: boolean; responseHash: string; result?: T }> {
  const existing = await store.get(params.idempotencyKey);
  if (existing) {
    return {
      deduplicated: true,
      responseHash: existing.responseHash,
    };
  }

  const result = await fn();
  const responseHash = sha256Hex(result);
  await store.save({
    idempotencyKey: params.idempotencyKey,
    jobId: params.jobId,
    nodeId: params.nodeId,
    responseHash,
  });

  return {
    deduplicated: false,
    responseHash,
    result,
  };
}
