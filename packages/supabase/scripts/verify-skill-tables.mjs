import https from "https";

const PROJECT_REF = "qgolznxdfokbggsdmxlu";
const SERVICE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFnb2x6bnhkZm9rYmdnc2RteGx1Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5MTAyMjk4NywiZXhwIjoyMTA2NTk4OTg3fQ.DIldM5dmpQhuGnD3gINt9jMx8C36ECl23LzA_axkk_E";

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
