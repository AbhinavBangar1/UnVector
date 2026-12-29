import { Redis } from "ioredis";

interface MemoryEntry {
  json: string;
  expiresAt: number;
}

const memoryCache = new Map<string, MemoryEntry>();
let redisClient: Redis | null = null;
let redisChecked = false;

function getRedisClient(): Redis | null {
  if (redisChecked) return redisClient;
  redisChecked = true;

  const url =
    process.env.REDIS_URL?.trim() ||
    process.env.UPSTASH_REDIS_URL?.trim() ||
    "";
  if (!url) return null;

  redisClient = new Redis(url, {
    maxRetriesPerRequest: 1,
    enableReadyCheck: false,
    lazyConnect: true,
    tls: url.startsWith("rediss://") ? { rejectUnauthorized: false } : undefined,
  });
  redisClient.on("error", () => {
    // Graceful fallback to L1 memory/DB when Redis is unreachable
  });
  return redisClient;
}

function getUpstashRestConfig(): { url: string; token: string } | null {
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim() ?? "";
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim() ?? "";
  if (!url || !token) return null;
  return { url: url.replace(/\/$/, ""), token };
}

async function readRemote(key: string): Promise<string | null> {
  const rest = getUpstashRestConfig();
  if (rest) {
    try {
      const res = await fetch(`${rest.url}/get/${encodeURIComponent(key)}`, {
        headers: { Authorization: `Bearer ${rest.token}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { result?: string | null };
        return typeof data.result === "string" ? data.result : null;
      }
    } catch {
      return null;
    }
  }

  const client = getRedisClient();
  if (client) {
    try {
      return await client.get(key);
    } catch {
      return null;
    }
  }
  return null;
}

async function writeRemote(key: string, json: string, ttlSeconds: number): Promise<void> {
  const rest = getUpstashRestConfig();
  if (rest) {
    try {
      await fetch(`${rest.url}/set/${encodeURIComponent(key)}?EX=${ttlSeconds}`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${rest.token}`,
          "Content-Type": "text/plain",
        },
        body: json,
      });
    } catch {
      // Ignore cache write errors
    }
    return;
  }

  const client = getRedisClient();
  if (client) {
    try {
      await client.set(key, json, "EX", ttlSeconds);
    } catch {
      // Ignore cache write errors
    }
  }
}

async function deleteRemote(keys: string[]): Promise<void> {
  if (keys.length === 0) return;

  const rest = getUpstashRestConfig();
  if (rest) {
    try {
      await fetch(`${rest.url}/del/${keys.map(encodeURIComponent).join("/")}`, {
        method: "POST",
        headers: { Authorization: `Bearer ${rest.token}` },
      });
    } catch {
      // Ignore
    }
  }

  const client = getRedisClient();
  if (client) {
    try {
      await client.del(...keys);
    } catch {
      // Ignore
    }
  }
}

export async function cacheGetOrSet<T>(
  key: string,
  ttlSeconds: number,
  fetcher: () => Promise<T>
): Promise<T> {
  if (process.env.NODE_ENV === "test") {
    return fetcher();
  }
  const now = Date.now();
  const l1 = memoryCache.get(key);
  if (l1 && l1.expiresAt > now) {
    return JSON.parse(l1.json) as T;
  }
  if (l1) memoryCache.delete(key);

  const l2 = await readRemote(key);
  if (l2 !== null) {
    memoryCache.set(key, {
      json: l2,
      expiresAt: now + Math.min(ttlSeconds, 120) * 1000,
    });
    return JSON.parse(l2) as T;
  }

  const fresh = await fetcher();
  const serialized = JSON.stringify(fresh);
  memoryCache.set(key, {
    json: serialized,
    expiresAt: now + Math.min(ttlSeconds, 120) * 1000,
  });
  void writeRemote(key, serialized, Math.max(ttlSeconds, 120));
  return fresh;
}

export async function cacheInvalidate(...keys: string[]): Promise<void> {
  for (const k of keys) {
    memoryCache.delete(k);
  }
  await deleteRemote(keys);
}

export async function cacheInvalidatePrefix(prefix: string): Promise<void> {
  const matched: string[] = [];
  for (const key of memoryCache.keys()) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
      matched.push(key);
    }
  }
  await deleteRemote(matched);
}
