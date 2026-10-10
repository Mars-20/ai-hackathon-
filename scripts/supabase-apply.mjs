// Task 1 tools-gateway: apply the two quota/guard migrations to DEV.
//
// Usage (from repo root):
//   $env:SUPABASE_DB_URL="postgres://postgres:<pw>@<host>:5432/postgres"
//   node scripts/supabase-apply.mjs
//
// DDL cannot travel over PostgREST, so application shells `psql` with
// SUPABASE_DB_URL. When SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are also set,
// a PostgREST smoke check proves migration 1 is live (service-key read on
// tool_family_quota). No secrets are hardcoded or printed. Exit 0 on success,
// 1 on apply/smoke failure, 2 on missing env/tooling.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const MIGRATIONS = [
  "20261010000001_assistant_tool_quota.sql",
  "20261010000002_trace_guard_events.sql",
].map((f) => join(ROOT, "supabase", "migrations", f));

function fail(msg) {
  console.error(`supabase-apply: ${msg}`);
  process.exit(1);
}

const DB_URL = process.env.SUPABASE_DB_URL;
if (!DB_URL) {
  console.error("supabase-apply: missing SUPABASE_DB_URL (direct Postgres URL for psql).");
  process.exit(2);
}
for (const f of MIGRATIONS) {
  if (!existsSync(f)) fail(`migration file missing: ${f}`);
}
const psqlCheck = spawnSync("psql", ["--version"], { encoding: "utf8" });
if (psqlCheck.status !== 0) {
  console.error("supabase-apply: `psql` not found on PATH (required to apply DDL).");
  process.exit(2);
}

for (const f of MIGRATIONS) {
  console.log(`supabase-apply: applying ${f}`);
  const r = spawnSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1", "-f", f], {
    encoding: "utf8",
  });
  if (r.status !== 0) {
    if (r.stderr) console.error(r.stderr);
    fail(`psql apply failed for ${f}`);
  }
}
console.log("supabase-apply: both migrations applied");

// PostgREST smoke check (optional): service-role read on the new ledger.
const URL = process.env.SUPABASE_URL;
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!URL || !SERVICE) {
  console.log("supabase-apply: SUPABASE_URL/SUPABASE_SERVICE_ROLE_KEY unset — smoke check skipped.");
  process.exit(0);
}
try {
  const res = await fetch(`${URL.replace(/\/$/, "")}/rest/v1/tool_family_quota?select=user_id&limit=0`, {
    headers: { apikey: SERVICE, Authorization: `Bearer ${SERVICE}` },
  });
  if (!res.ok) fail(`smoke check: tool_family_quota unreadable via service key (HTTP ${res.status})`);
  console.log("supabase-apply: smoke check PASS (tool_family_quota readable via service key).");
} catch (err) {
  fail(`smoke check request failed: ${err instanceof Error ? err.message : String(err)}`);
}
