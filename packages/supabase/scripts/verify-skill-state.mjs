import https from "https";

const PROJECT_REF = "qgolznxdfokbggsdmxlu";
const SERVICE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFnb2x6bnhkZm9rYmdnc2RteGx1Iiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImlhdCI6MTc5MTAyMjk4NywiZXhwIjoyMTA2NTk4OTg3fQ.DIldM5dmpQhuGnD3gINt9jMx8C36ECl23LzA_axkk_E";

function get(path, headers) {
  return new Promise((resolve, reject) => {
    const req = https.request({ 
      hostname: `${PROJECT_REF}.supabase.co`, 
      path, 
      method: "GET", 
      headers,
      timeout: 10000
    }, res => {
      let d = ""; 
      res.on("data", c => d += c); 
      res.on("end", () => resolve({ status: res.statusCode, body: d, headers: res.headers }));
    });
    req.on("error", reject);
    req.on("timeout", () => { req.destroy(); reject(new Error("Request timeout")); });
    req.end();
  });
}

async function main() {
  console.log("=== Skill Registry State Check ===\n");
  
  // Check tables
  console.log("1. Tables:");
  const tables = ["workspace_enabled_skills", "skill_pack_metadata"];
  for (const t of tables) {
    try {
      const r = await get(`/rest/v1/${t}?limit=0`,
        { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` });
      console.log(`   ${r.status === 200 ? '✅' : '❌'} ${t} (HTTP ${r.status})`);
    } catch (e) {
      console.log(`   ❌ ${t} (${e.message})`);
    }
  }

  // Check skill metadata count
  console.log("\n2. Skill Pack Metadata:");
  try {
    const r = await get(`/rest/v1/skill_pack_metadata?select=skill_name,display_name_en`,
      { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}` });
    
    if (r.status === 200) {
      const data = JSON.parse(r.body);
      console.log(`   Found ${data.length} skill packs:`);
      data.forEach(s => console.log(`     - ${s.skill_name}: ${s.display_name_en}`));
    } else {
      console.log(`   ❌ HTTP ${r.status}: ${r.body.slice(0, 100)}`);
    }
  } catch (e) {
    console.log(`   ❌ ${e.message}`);
  }

  // Check enabled skills
  console.log("\n3. Enabled Skills:");
  try {
    const r = await get(`/rest/v1/workspace_enabled_skills?select=count`,
      { apikey: SERVICE_KEY, Authorization: `Bearer ${SERVICE_KEY}`, Prefer: 'count=exact' });
    
    if (r.status === 200) {
      const count = r.headers['content-range']?.split('/')[1] || '0';
      console.log(`   ${count} workspace(s) have enabled skills`);
    } else {
      console.log(`   ❌ HTTP ${r.status}`);
    }
  } catch (e) {
    console.log(`   ❌ ${e.message}`);
  }

  console.log("\n" + "─".repeat(50));
  console.log("✅ State check complete");
}

main().catch(e => { console.error("Fatal:", e.message); process.exit(1); });
