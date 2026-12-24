import { Pool, type PoolClient } from "pg";
import { env } from "../config/env.js";

let poolInstance: Pool | null = null;

export function getPool(): Pool {
  if (!env.DATABASE_URL) {
    throw new Error(
      "DATABASE_URL is not configured. Set it in .env to connect to Supabase PostgreSQL."
    );
  }
  if (!poolInstance) {
    const needsSsl =
      env.DATABASE_URL.includes("supabase") ||
      env.DATABASE_URL.includes("sslmode=require") ||
      env.NODE_ENV === "production";

    poolInstance = new Pool({
      connectionString: env.DATABASE_URL,
      max: 10,
      idleTimeoutMillis: 30_000,
      connectionTimeoutMillis: 10_000,
      ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
    });
  }
  return poolInstance;
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

export async function checkDbHealth(): Promise<{
  connected: boolean;
  latencyMs?: number;
}> {
  if (!env.DATABASE_URL) return { connected: false };
  const start = Date.now();
  try {
    await getPool().query("SELECT 1");
    return { connected: true, latencyMs: Date.now() - start };
  } catch {
    return { connected: false };
  }
}

export async function closePool(): Promise<void> {
  if (poolInstance) {
    await poolInstance.end();
    poolInstance = null;
  }
}
