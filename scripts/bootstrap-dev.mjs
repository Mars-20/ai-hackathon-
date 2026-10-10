// Task 1 tools-gateway: DEV bootstrap — apply migrations, then schedule the
// nightly quota validator.
//
// Usage (from repo root):
//   $env:SUPABASE_DB_URL="postgres://postgres:<pw>@<host>:5432/postgres"
//   node scripts/bootstrap-dev.mjs
//
// Step 1 delegates to scripts/supabase-apply.mjs. Step 2 inserts the
// `validate_assistant_quota` job ONLY when SUPABASE_DB_URL is set, via a
// DO block guarded by to_regclass('cron.job') (+ pg_cron presence), mirroring
// the 0007 invite-expiry precedent: absent pg_cron is a NOTICE no-op, never a
// bootstrap failure. No secrets are hardcoded or printed.
import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));

const applied = spawnSync("node", [join(HERE, "supabase-apply.mjs")], {
  encoding: "utf8",
  stdio: "inherit",
  env: process.env,
});
if (applied.status !== 0) {
  console.error(`bootstrap-dev: supabase-apply.mjs failed (exit ${applied.status}).`);
  process.exit(applied.status ?? 1);
}

const DB_URL = process.env.SUPABASE_DB_URL;
if (!DB_URL) {
  console.log("bootstrap-dev: SUPABASE_DB_URL unset — cron scheduling skipped (no DB handle).");
  process.exit(0);
}

// Nightly clamp: used can never exceed max (defensive; consume-path already
// enforces it). Plain SQL text — no helper function needed.
const cronCommand =
  'UPDATE public.tool_family_quota SET used = LEAST(used, "max") WHERE used > "max"';
const scheduleSql = `DO $$
BEGIN
  IF to_regclass('cron.job') IS NOT NULL
     AND EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    IF EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'validate_assistant_quota') THEN
      PERFORM cron.unschedule('validate_assistant_quota');
    END IF;
    PERFORM cron.schedule('validate_assistant_quota', '0 4 * * *', '${cronCommand}');
    RAISE NOTICE 'validate_assistant_quota scheduled daily 04:00 UTC.';
  ELSE
    RAISE NOTICE 'pg_cron absent: validate_assistant_quota NOT scheduled (consume-path still enforces caps).';
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'validate_assistant_quota cron scheduling skipped: %', SQLERRM;
END $$;`;

const r = spawnSync("psql", [DB_URL, "-v", "ON_ERROR_STOP=1"], {
  encoding: "utf8",
  input: scheduleSql,
});
if (r.status !== 0) {
  if (r.stderr) console.error(r.stderr);
  console.error("bootstrap-dev: cron scheduling failed.");
  process.exit(1);
}
if (r.stderr) console.error(r.stderr);
console.log("bootstrap-dev: done.");
