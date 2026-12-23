import https from "https";

const PROJECT_REF = process.env.SUPABASE_PROJECT_REF;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!PROJECT_REF || !SERVICE_KEY) {
  throw new Error("Set SUPABASE_PROJECT_REF and SUPABASE_SERVICE_ROLE_KEY in the environment.");
}

const NEW_TABLES = ["workspace_enabled_skills", "skill_pack_metadata"];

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

async function main() {
  console.log("=== Verifying Skill Registry Tables ===\n");
  let ok = 0, fail = 0;
  for (const t of NEW_TABLES) {
    const e = await checkTable(t);
    if (e) { ok++; console.log(`✅ ${t}`); }
    else { fail++; console.log(`⬜ ${t} — missing`); }
  }
  console.log(`\n${ok}/${NEW_TABLES.length} tables found`);
  if (ok === NEW_TABLES.length) console.log("✅ All tables exist!");
}

main().catch(e => { console.error("Error:", e); process.exit(1); });
