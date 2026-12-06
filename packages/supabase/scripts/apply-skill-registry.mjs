/**
 * Apply skill registry migration via Supabase Management API
 * 
 * Reads 20261203000000_skill_pack_registry.sql and applies it via POST /database/query
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import https from "https";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PROJECT_REF = "qgolznxdfokbggsdmxlu";
const ACCESS_TOKEN = process.env.SUPABASE_ACCESS_TOKEN;
if (!ACCESS_TOKEN) throw new Error("Set SUPABASE_ACCESS_TOKEN in the process environment.");
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!SERVICE_KEY) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY in the process environment.");

const migrationPath = path.resolve(__dirname, "../migrations/20261203000000_skill_pack_registry.sql");
const sql = fs.readFileSync(migrationPath, "utf8");

const NEW_TABLES = ["workspace_enabled_skills", "skill_pack_metadata"];

function post(hostname, path, headers, body) {
  return new Promise((resolve, reject) => {
    const str = JSON.stringify(body);
    const req = https.request({
      hostname, path, method: "POST",
      headers: { ...headers, "Content-Type": "application/json", "Content-Length": Buffer.byteLength(str) },
    }, res => {
      let d = ""; res.on("data", c => d += c); res.on("end", () => resolve({ status: res.statusCode, body: d }));
    });
    req.on("error", reject); req.write(str); req.end();
  });
}

function get(hostname, path, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request({ hostname, path, method: "GET", headers }, res => {
      let d = ""; res.on("data", c => d += c); res.on("end", () => resolve({ status: res.statusCode, body: d }));
    });
    req.on("error", reject); req.end();
  });
}

async function checkTable(t) {
  const r = await get(`${PROJECT_REF}.supabase.co`, `/rest/v1/${t}?limit=0`,
    { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` });
  return r.status === 200;
}

async function runViaMgmtAPI(sql, label) {
  const r = await post("api.supabase.com",
    `/v1/projects/${PROJECT_REF}/database/query`,
    { Authorization: `Bearer ${ACCESS_TOKEN}` },
    { query: sql }
  );
  return r;
}

async function applyMigration() {
  console.log("=== Skill Registry Migration ===\n");
  console.log(`Project: ${PROJECT_REF}`);
  
  console.log("\n1. Applying migration...");
  const r = await runViaMgmtAPI(sql, "skill_pack_registry");
  console.log(`   HTTP ${r.status}: ${r.body.slice(0, 300)}`);

  if (r.status !== 200 && r.status !== 201) {
    console.error("❌ Migration failed");
    console.error(`Response: ${r.body}`);
    process.exit(1);
  }

  console.log("   ✅ Migration applied");

  console.log("\n2. Verifying tables...");
  let ok = 0, fail = 0;
  for (const t of NEW_TABLES) {
    const e = await checkTable(t);
    if (e) { ok++; console.log(`   ✅ ${t}`); }
    else { fail++; console.log(`   ⬜ ${t} — missing`); }
  }

  console.log(`\n${"─".repeat(40)}`);
  if (fail === 0) {
    console.log("✅ Skill registry migration successful!");
  } else {
    console.error(`⚠️  ${fail} tables still missing`);
    process.exit(1);
  }
}

applyMigration().catch((err) => {
  console.error("Exception:", err);
  process.exit(1);
});
