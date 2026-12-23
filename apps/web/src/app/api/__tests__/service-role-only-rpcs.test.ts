import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const MIGRATION = path.join(
  REPO_ROOT,
  "supabase",
  "migrations",
  "20261221131924_service_role_only_sensitive_rpcs.sql",
);

describe("service-role-only database boundary migration", () => {
  const sql = fs.readFileSync(MIGRATION, "utf8");

  test("revokes direct access to internal ledgers from client roles", () => {
    expect(sql).toMatch(
      /revoke all privileges on table[\s\S]*?assistant_quota[\s\S]*?workspace_spend[\s\S]*?from public, anon, authenticated/i,
    );
    expect(sql).toMatch(
      /grant all privileges on table[\s\S]*?workspace_spend[\s\S]*?to service_role/i,
    );
  });

  test("restricts high-impact RPCs to service_role", () => {
    for (const statement of [
      "revoke all on function public.add_workspace_spend(text, numeric)",
      "revoke all on function public.get_workspace_spend(text)",
      "revoke all on function public.consume_trial(uuid, uuid)",
      "revoke all on function public.log_assistant_action(uuid, uuid, text, text, text, boolean, text, integer, uuid)",
    ]) {
      expect(sql.toLowerCase()).toContain(statement.toLowerCase());
    }
    expect(sql).toMatch(/from public, anon, authenticated/i);
    expect(sql).toMatch(/grant execute on function public\.add_workspace_spend\(text, numeric\)[\s\S]*?to service_role/i);
    expect(sql).toMatch(/grant execute on function public\.consume_trial\(uuid, uuid\)[\s\S]*?to service_role/i);
  });

  test("limits platform-admin lookups to self, another admin, or service_role", () => {
    expect(sql).toMatch(/p_user = \(select auth\.uid\(\)\)/i);
    expect(sql).toMatch(/\(select auth\.role\(\)\) = 'service_role'/i);
    expect(sql).toMatch(/revoke all on function public\.is_platform_admin\(uuid\) from public, anon/i);
  });
});
