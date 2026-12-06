/**
 * Apply skill registry migration (idempotent version) via Supabase Management API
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

const migrationPath = path.resolve(__dirname, "../migrations/20261203000001_skill_pack_registry_idempotent.sql");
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

async function runViaMgmtAPI(sql) {
  const r = await post("api.supabase.com",
    `/v1/projects/${PROJECT_REF}/database/query`,
    { Authorization: `Bearer ${ACCESS_TOKEN}` },
    { query: sql }
  );
  return r;
}

async function main() {
  console.log("=== Skill Registry Migration (Idempotent) ===\n");
  console.log(`Project: ${PROJECT_REF}`);
  
  console.log("\n1. Checking existing tables...");
  for (const t of NEW_TABLES) {
    const exists = await checkTable(t);
    console.log(`   ${exists ? '✅' : '⬜'} ${t}`);
  }

  console.log("\n2. Applying idempotent migration...");
  const r = await runViaMgmtAPI(sql);
  
  if (r.status !== 200 && r.status !== 201) {
    console.error(`   ❌ HTTP ${r.status}`);
    console.error(`   Response: ${r.body}`);
    
    // Try to parse error
    try {
      const err = JSON.parse(r.body);
      if (err.message) {
        console.error(`   Error: ${err.message}`);
      }
    } catch {}
    
    process.exit(1);
  }

  console.log("   ✅ Migration applied successfully");

  console.log("\n3. Verifying tables...");
  let ok = 0, fail = 0;
  for (const t of NEW_TABLES) {
    const e = await checkTable(t);
    if (e) { ok++; console.log(`   ✅ ${t}`); }
    else { fail++; console.log(`   ⬜ ${t} — missing`); }
  }

  // Check skill metadata count
  console.log("\n4. Verifying skill metadata...");
  const countR = await get(`${PROJECT_REF}.supabase.co`, `/rest/v1/skill_pack_metadata?select=count`,
    { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'count=exact' });
  
  if (countR.status === 200) {
    try {
      const countHeader = countR.body.match(/"count":(\d+)/);
      if (countHeader) {
        const count = countHeader[1];
        console.log(`   ✅ ${count} skill packs loaded`);
      }
    } catch {}
  }

  console.log(`\n${"─".repeat(50)}`);
  if (fail === 0) {
    console.log("✅ Skill registry migration complete!");
    console.log("\nNext steps:");
    console.log("1. Navigate to /settings/skills in your app");
    console.log("2. Enable skills for your workspace");
    console.log("3. Test API routes with enabled/disabled skills");
  } else {
    console.error(`⚠️  ${fail} tables still missing`);
    process.exit(1);
  }
}

main().catch(e => { console.error("Fatal:", e.message); process.exit(1); });
