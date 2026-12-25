#!/usr/bin/env node
// Minimal raw-SQL migration runner (timestamp-ordered files, see docs/03-architecture/database-schema.md §6)
import { readdirSync, readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const migrationsDir = join(root, "db", "migrations");

// Load .env manually (no dotenv dependency needed)
try {
  const envFile = readFileSync(join(root, ".env"), "utf8");
  for (const line of envFile.split("\n")) {
    const m = line.match(/^([A-Z_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
  }
} catch {} // .env optional

const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? "postgresql://eduflow:eduflow_dev@localhost:5432/eduflow" });
await client.connect();

await client.query(`
  CREATE TABLE IF NOT EXISTS schema_migrations (
    filename TEXT PRIMARY KEY,
    applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )
`);

const applied = new Set((await client.query("SELECT filename FROM schema_migrations")).rows.map((r) => r.filename));
const files = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql")).sort();

for (const file of files) {
  if (applied.has(file)) continue;
  const sql = readFileSync(join(migrationsDir, file), "utf8");
  try {
    await client.query("BEGIN");
    await client.query(sql);
    await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
    await client.query("COMMIT");
    console.log(`applied ${file}`);
  } catch (err) {
    await client.query("ROLLBACK");
    console.error(`FAILED ${file}:`, err.message);
    process.exit(1);
  }
}

await client.end();
console.log("migrations up to date");
