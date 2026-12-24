import type { JobState } from "./schemas.js";

/**
 * Explicit DAG state-machine transition table.
 * Prevents free-form or out-of-order agent transitions.
 */
export const ALLOWED_TRANSITIONS: Record<JobState, readonly JobState[]> = {
  INGESTED: ["DISCOVERED"],
  DISCOVERED: ["POLICY_GATED"],
  POLICY_GATED: ["POLICY_GATED", "EXECUTING"],
  EXECUTING: ["VERIFYING", "QUARANTINED"],
  VERIFYING: ["QUARANTINED", "CERTIFIED"],
  QUARANTINED: ["VERIFYING"],
  CERTIFIED: [],
};

export class InvalidStateTransitionError extends Error {
  public readonly fromState: JobState;
  public readonly toState: JobState;

  constructor(fromState: JobState, toState: JobState) {
    super(`Invalid DAG state transition: ${fromState} -> ${toState}`);
    this.name = "InvalidStateTransitionError";
    this.fromState = fromState;
    this.toState = toState;
  }
}

export function canTransition(fromState: JobState, toState: JobState): boolean {
  return ALLOWED_TRANSITIONS[fromState].includes(toState);
}

export function assertValidTransition(fromState: JobState, toState: JobState): void {
  if (!canTransition(fromState, toState)) {
    throw new InvalidStateTransitionError(fromState, toState);
  }
}
