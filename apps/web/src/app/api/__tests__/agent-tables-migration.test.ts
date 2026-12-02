import { describe, test, expect } from "vitest";
import fs from "fs";
import path from "path";

function repoRoot(): string {
  const cwd = process.cwd();
  if (path.basename(cwd) === "web" && fs.existsSync(path.join(cwd, "package.json"))) {
    return path.resolve(cwd, "..", "..");
  }
  return path.resolve(cwd);
}

describe("Migrations 0009 & 0010 Schema & RLS Guard", () => {
  const mig0009 = fs.readFileSync(
    path.join(repoRoot(), "supabase", "migrations", "20261129200000_company_context.sql"),
    "utf8"
  );
  const mig0010 = fs.readFileSync(
    path.join(repoRoot(), "supabase", "migrations", "20261129200001_agent_tables.sql"),
    "utf8"
  );

  test("company_context table enables RLS and enforces workspace membership", () => {
    expect(mig0009).toContain("ALTER TABLE public.company_context ENABLE ROW LEVEL SECURITY;");
    expect(mig0009).toContain("CREATE POLICY \"members_can_read_context\"");
    expect(mig0009).toContain("CREATE POLICY \"members_can_write_context\"");
    expect(mig0009).toContain("private.is_workspace_member(workspace_id)");
    expect(mig0009).toContain("REFERENCES public.workspaces(id) ON DELETE CASCADE");
    expect(mig0009).toContain("REFERENCES public.startups(id)   ON DELETE CASCADE");
  });

  const agentTables = [
    "social_posts",
    "landing_pages",
    "page_leads",
    "job_roles",
    "interview_questions",
    "candidates",
  ];

  test.each(agentTables)("%s enables RLS and enforces workspace isolation", (table) => {
    expect(mig0010).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
    expect(mig0010).toMatch(new RegExp(`ON public\\.${table}[\\s\\S]*?private\\.is_workspace_member\\(workspace_id\\)`));
  });

  test("page_leads enforces strict Egypt PDPL consent check on insert", () => {
    expect(mig0010).toContain("consent_given = true");
    expect(mig0010).toContain("length(trim(consent_text)) > 0");
  });

  test("foreign key cascades are properly configured across all tables", () => {
    expect(mig0010).toContain("REFERENCES public.landing_pages(id) ON DELETE CASCADE");
    expect(mig0010).toContain("REFERENCES public.job_roles(id)  ON DELETE CASCADE");
  });
});
