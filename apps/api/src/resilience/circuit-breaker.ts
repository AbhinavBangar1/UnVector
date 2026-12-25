export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export class CircuitOpenError extends Error {
  public readonly connectorKey: string;

  constructor(connectorKey: string) {
    super(`Circuit breaker is OPEN for connector '${connectorKey}'`);
    this.name = "CircuitOpenError";
    this.connectorKey = connectorKey;
  }
}

interface BreakerEntry {
  state: CircuitState;
  failures: number;
  openedAt: number | null;
}

export class CircuitBreaker {
  private readonly entries = new Map<string, BreakerEntry>();

  constructor(
    private readonly failureThreshold: number = 3,
    private readonly cooldownMs: number = 15_000,
    private readonly nowFn: () => number = () => Date.now()
  ) {}

  private getEntry(key: string): BreakerEntry {
    let entry = this.entries.get(key);
    if (!entry) {
      entry = { state: "CLOSED", failures: 0, openedAt: null };
      this.entries.set(key, entry);
    }
    if (
      entry.state === "OPEN" &&
      entry.openedAt !== null &&
      this.nowFn() - entry.openedAt >= this.cooldownMs
    ) {
      entry.state = "HALF_OPEN";
    }
    return entry;
  }

  public getState(key: string): CircuitState {
    return this.getEntry(key).state;
  }

  public async execute<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const entry = this.getEntry(key);
    if (entry.state === "OPEN") {
      throw new CircuitOpenError(key);
    }

    try {
      const result = await fn();
      entry.state = "CLOSED";
      entry.failures = 0;
      entry.openedAt = null;
      return result;
    } catch (err) {
      entry.failures += 1;
      if (entry.state === "HALF_OPEN" || entry.failures >= this.failureThreshold) {
        entry.state = "OPEN";
        entry.openedAt = this.nowFn();
      }
      throw err;
    }
  }

  public reset(key?: string): void {
    if (key) this.entries.delete(key);
    else this.entries.clear();
  }
}
