// Task 1 tools-gateway: assert the tool_family_quota no-anon invariant on DEV.
//
// Usage (from repo root):
//   $env:SUPABASE_DB_URL="postgres://postgres:<pw>@<host>:5432/postgres"
//   node scripts/supabase-check.mjs
//
// Checks (all must hold):
//   1. information_schema.role_table_grants has ZERO rows granting
//      tool_family_quota to anon / public / authenticated.
//   2. RLS is enabled on tool_family_quota.
//   3. pg_policies holds ZERO policies on tool_family_quota (service-role only).
//   4. The three RPCs (consume/refund/refund_both) exist.
// No secrets are hardcoded or printed. Exit 0 when all hold, 1 on violation,
// 2 on missing env/tooling.
import { spawnSync } from "node:child_process";

const DB_URL = process.env.SUPABASE_DB_URL;
if (!DB_URL) {
  console.error("supabase-check: missing SUPABASE_DB_URL (direct Postgres URL for psql).");
  process.exit(2);
}
const psqlCheck = spawnSync("psql", ["--version"], { encoding: "utf8" });
if (psqlCheck.status !== 0) {
  console.error("supabase-check: `psql` not found on PATH.");
  process.exit(2);
}

function query(sql) {
  const r = spawnSync("psql", [DB_URL, "-tAX", "-c", sql], { encoding: "utf8" });
  if (r.status !== 0) {
    console.error(r.stderr || "psql query failed");
    process.exit(1);
  }
  return r.stdout.trim();
}

let failures = 0;
function check(name, cond, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${extra ? ` — ${extra}` : ""}`);
  if (!cond) failures++;
}

const grants = query(
  "select coalesce(string_agg(distinct grantee, ',' order by grantee), '') " +
    "from information_schema.role_table_grants " +
    "where table_schema = 'public' and table_name = 'tool_family_quota' " +
    "and grantee in ('anon', 'public', 'authenticated')"
);
check("no public grants on tool_family_quota", grants === "", `grantees: ${grants || "(none)"}`);

const rls = query(
  "select relrowsecurity::text from pg_class where relnamespace = 'public'::regnamespace and relname = 'tool_family_quota'"
);
check("RLS enabled on tool_family_quota", rls === "true", `relrowsecurity=${rls || "?"}`);

const policies = query(
  "select count(*) from pg_policies where schemaname = 'public' and tablename = 'tool_family_quota'"
);
check("zero policies on tool_family_quota (service-role only)", policies === "0", `count=${policies}`);

const fns = query(
  "select coalesce(string_agg(p.oid::regprocedure::text, ',' order by 1), '') from pg_proc p " +
    "join pg_namespace n on n.oid = p.pronamespace " +
    "where n.nspname = 'public' and p.proname in " +
    "('consume_tool_family', 'refund_tool_family', 'refund_both_global_and_family')"
);
const fnCount = fns === "" ? 0 : fns.split(",").length;
check("three quota RPCs exist", fnCount === 3, `found: ${fns || "(none)"}`);

console.log(failures === 0 ? "supabase-check: ALL PASS" : `supabase-check: ${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
