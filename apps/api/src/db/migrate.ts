import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { logger } from "../lib/logger.js";
import { closePool, getPool, withTransaction } from "./pool.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function resolveMigrationsDir(): Promise<string> {
  const localDir = path.join(__dirname, "migrations");
  try {
    await fs.access(localDir);
    return localDir;
  } catch {
    return path.resolve(__dirname, "../../src/db/migrations");
  }
}

export async function runMigrations(): Promise<string[]> {
  const pool = getPool();
  await pool.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      filename TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const migrationsDir = await resolveMigrationsDir();
  const files = (await fs.readdir(migrationsDir))
    .filter((f) => f.endsWith(".sql"))
    .sort();

  const { rows } = await pool.query<{ filename: string }>(
    "SELECT filename FROM schema_migrations"
  );
  const applied = new Set(rows.map((r) => r.filename));
  const newlyApplied: string[] = [];

  for (const file of files) {
    if (applied.has(file)) continue;
    const sql = await fs.readFile(path.join(migrationsDir, file), "utf8");
    await withTransaction(async (client) => {
      await client.query(sql);
      await client.query(
        "INSERT INTO schema_migrations (filename) VALUES ($1)",
        [file]
      );
    });
    newlyApplied.push(file);
    logger.info({ migration: file }, "Applied database migration");
  }

  return newlyApplied;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  runMigrations()
    .then(async (applied) => {
      logger.info({ appliedCount: applied.length, applied }, "Migrations complete");
      await closePool();
    })
    .catch(async (err) => {
      logger.error({ err: err instanceof Error ? err.message : String(err) }, "Migration failed");
      await closePool();
      process.exit(1);
    });
}
