import { describe, expect, test, vi, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { prospectSearch } from "../../../../../../packages/tools/prospect_search";

// Req 11.4 / Property 18: the Apollo hard limit is enforced at the database
// level. There is no live database in this workspace, so the migration is
// parsed statically and the application write path is exercised with an
// injected fake client.

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const MIGRATIONS_DIR = path.join(REPO_ROOT, "supabase", "migrations");

const COMPLIANCE_MIGRATION = "20261021000001_compliance_privacy.sql";
const PROSPECTS_MIGRATION = "20240101000014_prospects_l3.sql";

function readMigration(file: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
}

function readToolSource(): string {
  return fs.readFileSync(
    path.join(REPO_ROOT, "packages", "tools", "prospect_search.ts"),
    "utf8",
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Req 11.4: Apollo hard limit at the database level", () => {
  test("the compliance migration installs the write scope guard", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/create or replace function public\.set_write_scope/i);
    expect(sql).toMatch(/create or replace function public\.assert_write_scope/i);
    expect(sql).toMatch(/trg_leads_write_scope/i);
    expect(sql).toMatch(/trg_messages_write_scope/i);
    expect(sql).toMatch(/trg_prospects_write_scope/i);
  });

  test("the compliance migration rejects Apollo provenance on leads and messages", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/public\.leads_reject_apollo_provenance/i);
    expect(sql).toMatch(/trg_leads_reject_apollo_provenance/i);
    expect(sql).toMatch(/public\.messages_reject_apollo_provenance/i);
    expect(sql).toMatch(/trg_messages_reject_apollo_provenance/i);
    expect(sql).toMatch(/Apollo hard limit \(403\)/);
  });

  test("the compliance migration never writes Apollo data into leads or messages", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).not.toMatch(/insert\s+into\s+(public\.)?leads\b/i);
    expect(sql).not.toMatch(/insert\s+into\s+(public\.)?messages\b/i);
    expect(sql).not.toMatch(/insert\s+into\s+(public\.)?leads\s*\(/i);
    expect(sql).not.toMatch(/insert\s+into\s+(public\.)?messages\s*\(/i);
  });

  test("the compliance migration exposes the prospects-only insert RPC", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/create or replace function public\.apollo_prospect_insert/i);
    expect(sql).toMatch(/insert\s+into\s+public\.prospects/i);
    expect(sql).toMatch(/set_write_scope\('prospects'\)/i);
  });

  test("the leads source check never allows the apollo source", () => {
    const sql = readMigration(PROSPECTS_MIGRATION);

    const check = sql.match(/leads_source_check[\s\S]*?check\s*\(([^)]*)\)/i);
    expect(check).not.toBeNull();
    expect(check![1]).not.toMatch(/'apollo'/i);
    expect(check![1]).toMatch(/'prospect_manual_convert'/i);
  });

  test("the prospects migration documents that it does not copy into messages", () => {
    const sql = readMigration(PROSPECTS_MIGRATION);

    expect(sql).not.toMatch(/insert\s+into\s+(public\.)?messages[\s\S]{0,120}prospect/i);
    expect(sql).not.toMatch(/create[\s\S]{0,80}view[\s\S]{0,80}messages[\s\S]{0,120}prospect/i);
  });
});

describe("Req 11.4: the application write path", () => {
  test("the prospect_search tool never targets leads or messages", () => {
    const source = readToolSource();

    expect(source).not.toMatch(/from\(\s*["'`]leads["'`]\s*\)/i);
    expect(source).not.toMatch(/from\(\s*["'`]messages["'`]\s*\)/i);
    expect(source).not.toMatch(/from\(\s*["'`]leads["'`]_/i);
  });

  test("prospect_search writes only to prospects", async () => {
    vi.stubEnv("APOLLO_API_KEY", "test-key");

    const calls: Array<{ table: string }> = [];
    const db = {
      from: (table: string) => ({
        insert: async () => {
          calls.push({ table });
          return { error: null };
        },
      }),
    };

    const res = await prospectSearch(
      { startup_id: "s-1", target_customer: "CTO", domain: "saas" },
      db,
      (async () => ({
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          pagination: { total_entries: 1 },
          people: [
            {
              id: "ap-1",
              name: "Jane Doe",
              title: "CTO",
              organization: { name: "Acme" },
              email: "jane@acme.co",
            },
          ],
        }),
      })) as unknown as typeof fetch,
    );

    expect(res.inserted).toBe(1);
    expect(calls).toHaveLength(1);
    expect(calls[0].table).toBe("prospects");
  });

  test("prospect_search prefers the scope-pinned prospects RPC when available", async () => {
    vi.stubEnv("APOLLO_API_KEY", "test-key");

    const rpcCalls: Array<{ fn: string; args: Record<string, unknown> }> = [];
    const tableCalls: Array<{ table: string }> = [];
    const db = {
      from: (table: string) => ({
        insert: async () => {
          tableCalls.push({ table });
          return { error: null };
        },
      }),
      rpc: async (fn: string, args: Record<string, unknown>) => {
        rpcCalls.push({ fn, args });
        return { error: null, data: 1 };
      },
    };

    const res = await prospectSearch(
      { startup_id: "s-1", target_customer: "CTO", domain: "saas" },
      db,
      (async () => ({
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          pagination: { total_entries: 1 },
          people: [{ id: "ap-1", name: "Jane Doe", title: "CTO" }],
        }),
      })) as unknown as typeof fetch,
    );

    expect(res.inserted).toBe(1);
    expect(rpcCalls).toHaveLength(1);
    expect(rpcCalls[0].fn).toBe("apollo_prospect_insert");
    expect(Array.isArray(rpcCalls[0].args.p_rows)).toBe(true);
    // The RPC is the only write: no direct table write happened.
    expect(tableCalls).toHaveLength(0);
  });

  test("the fallback path still writes only to prospects", async () => {
    vi.stubEnv("APOLLO_API_KEY", "test-key");

    const tableCalls: Array<{ table: string }> = [];
    const db = {
      from: (table: string) => ({
        insert: async () => {
          tableCalls.push({ table });
          return { error: null };
        },
      }),
      rpc: async () => ({ error: { message: "function does not exist" } }),
    };

    const res = await prospectSearch(
      { startup_id: "s-1", target_customer: "CTO", domain: "saas" },
      db,
      (async () => ({
        ok: true,
        status: 200,
        text: async () => "",
        json: async () => ({
          pagination: { total_entries: 1 },
          people: [{ id: "ap-1", name: "Jane Doe", title: "CTO" }],
        }),
      })) as unknown as typeof fetch,
    );

    expect(res.inserted).toBe(1);
    expect(tableCalls.map((c) => c.table)).toEqual(["prospects"]);
  });
});
