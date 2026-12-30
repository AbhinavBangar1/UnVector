import crypto from "node:crypto";
import type { AgentRole, AgentTrace, ToolScope } from "@unvector/shared";
import { sha256Hex } from "./subject-hasher.js";

export const GENESIS_HASH =
  "sha256:0000000000000000000000000000000000000000000000000000000000000000";

export interface TraceHashInput {
  prevTraceHash: string;
  jobId: string;
  nodeId: string | null;
  agentRole: AgentRole;
  toolScope: ToolScope;
  attemptId: string;
  summary: string;
  inputHash: string;
  outputHash: string;
  latencyMs: number;
  createdAt: string;
}

export function computeTraceHash(input: TraceHashInput): string {
  return sha256Hex({
    prevTraceHash: input.prevTraceHash,
    jobId: input.jobId,
    nodeId: input.nodeId,
    agentRole: input.agentRole,
    toolScope: input.toolScope,
    attemptId: input.attemptId,
    summary: input.summary,
    inputHash: input.inputHash,
    outputHash: input.outputHash,
    latencyMs: input.latencyMs,
    createdAt: input.createdAt,
  });
}

export function buildTraceEntry(
  params: Omit<TraceHashInput, "createdAt"> & { id?: string; createdAt?: string }
): AgentTrace {
  const createdAt = params.createdAt ?? new Date().toISOString();
  const traceHash = computeTraceHash({
    ...params,
    createdAt,
  });

  return {
    id: params.id ?? crypto.randomUUID(),
    jobId: params.jobId,
    nodeId: params.nodeId,
    agentRole: params.agentRole,
    toolScope: params.toolScope,
    attemptId: params.attemptId,
    summary: params.summary,
    inputHash: params.inputHash,
    outputHash: params.outputHash,
    latencyMs: params.latencyMs,
    prevTraceHash: params.prevTraceHash,
    traceHash,
    createdAt,
  };
}

/**
 * Produces an ISO-8601 timestamp guaranteed to be strictly greater than `prevIso`
 * by at least 1ms so batched wave traces never tie on SQL `ORDER BY created_at ASC`.
 */
export function nextMonotonicIso(prevIso?: string): string {
  const now = Date.now();
  const prevMs = prevIso ? Date.parse(prevIso) : Number.NaN;
  const nextMs = Number.isFinite(prevMs) && prevMs >= now ? prevMs + 1 : now;
  return new Date(nextMs).toISOString();
}

/**
 * Reconstructs hash-chain order when SQL rows share identical timestamps
 * (ties in `ORDER BY created_at ASC`). Unlinked/tampered tail rows keep their original order
 * so `verifyTraceChain` still detects genuine breaks or hash tampering.
 */
export function orderTracesByChain(traces: AgentTrace[]): AgentTrace[] {
  if (traces.length <= 1) return [...traces];

  const byPrev = new Map<string, AgentTrace[]>();
  for (const trace of traces) {
    const bucket = byPrev.get(trace.prevTraceHash);
    if (bucket) {
      bucket.push(trace);
    } else {
      byPrev.set(trace.prevTraceHash, [trace]);
    }
  }

  const ordered: AgentTrace[] = [];
  const visited = new Set<string>();
  let expectedPrev = GENESIS_HASH;

  while (ordered.length < traces.length) {
    const bucket = byPrev.get(expectedPrev);
    const next = bucket?.find((t) => !visited.has(t.id));
    if (!next) break;
    visited.add(next.id);
    ordered.push(next);
    expectedPrev = next.traceHash;
  }

  if (ordered.length < traces.length) {
    for (const trace of traces) {
      if (!visited.has(trace.id)) {
        ordered.push(trace);
      }
    }
  }

  return ordered;
}

/**
 * Computes a binary SHA-256 Merkle root over an ordered list of trace hashes.
 */
export function computeMerkleRoot(hashes: string[]): string {
  if (hashes.length === 0) return GENESIS_HASH;
  let layer = [...hashes];
  while (layer.length > 1) {
    const next: string[] = [];
    for (let i = 0; i < layer.length; i += 2) {
      const left = layer[i];
      const right = layer[i + 1] ?? left;
      next.push(sha256Hex(`${left}|${right}`));
    }
    layer = next;
  }
  return layer[0];
}

export interface ChainVerificationResult {
  valid: boolean;
  totalLinks: number;
  brokenAtIndex: number | null;
  merkleRoot: string;
  reason?: string;
}

export function verifyTraceChain(traces: AgentTrace[]): ChainVerificationResult {
  if (traces.length === 0) {
    return {
      valid: true,
      totalLinks: 0,
      brokenAtIndex: null,
      merkleRoot: GENESIS_HASH,
    };
  }

  for (let i = 0; i < traces.length; i++) {
    const curr = traces[i];
    const expectedPrev = i === 0 ? GENESIS_HASH : traces[i - 1].traceHash;
    if (curr.prevTraceHash !== expectedPrev) {
      return {
        valid: false,
        totalLinks: traces.length,
        brokenAtIndex: i,
        merkleRoot: computeMerkleRoot(traces.map((t) => t.traceHash)),
        reason: `Broken prevTraceHash link at index ${i}`,
      };
    }

    const recomputed = computeTraceHash({
      prevTraceHash: curr.prevTraceHash,
      jobId: curr.jobId,
      nodeId: curr.nodeId,
      agentRole: curr.agentRole,
      toolScope: curr.toolScope,
      attemptId: curr.attemptId,
      summary: curr.summary,
      inputHash: curr.inputHash,
      outputHash: curr.outputHash,
      latencyMs: curr.latencyMs,
      createdAt: curr.createdAt,
    });

    if (recomputed !== curr.traceHash) {
      return {
        valid: false,
        totalLinks: traces.length,
        brokenAtIndex: i,
        merkleRoot: computeMerkleRoot(traces.map((t) => t.traceHash)),
        reason: `Hash mismatch at trace index ${i}`,
      };
    }
  }

  return {
    valid: true,
    totalLinks: traces.length,
    brokenAtIndex: null,
    merkleRoot: computeMerkleRoot(traces.map((t) => t.traceHash)),
  };
}
