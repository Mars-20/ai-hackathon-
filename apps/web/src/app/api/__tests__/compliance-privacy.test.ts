import { describe, expect, test } from "vitest";
import fs from "node:fs";
import path from "node:path";

import { TENANT_DATA_TABLES } from "@/lib/compliance/tenant-tables";
import { CRON_SCHEDULES } from "@/lib/cron-schedules";

// Req 11.2 / 11.3 / 11.5 / 11.6 - Compliance & Privacy.
//
// There is no live database in this workspace, so the database side is proven
// by parsing the migration statically. The TypeScript registry that the
// application uses must stay identical to the SQL registry, otherwise the
// retention sweep and the erasure flow would silently miss rows.

const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const MIGRATIONS_DIR = path.join(REPO_ROOT, "supabase", "migrations");
const COMPLIANCE_MIGRATION = "20261021000001_compliance_privacy.sql";
const ERASURE_RELIABILITY_MIGRATION = "20261129000000_erasure_active_request_uniqueness.sql";
const ERASURE_VISIBILITY_MIGRATION = "20261129010000_erasure_hide_staged_rows.sql";
const OR_PRIVACY_MIGRATION = "20261129120000_or_engine_schema_privacy.sql";
const IMPROVEMENT_FEEDBACK_MIGRATION = "20261209120000_improvement_feedback_and_indexes.sql";

function readMigration(file: string): string {
  return fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8");
}

function readRepoFile(...segments: string[]): string {
  return fs.readFileSync(path.join(REPO_ROOT, ...segments), "utf8");
}

interface SqlRegistryRow {
  tableName: string;
  scopeKind: string;
  hopChain: string[];
  primaryKey: string[];
  createdAtColumn: string | null;
  softDeleteColumn: string | null;
  retentionManaged: boolean;
  erasureManaged: boolean;
}

const REGISTRY_ROW_RE =
  /\(\s*'([^']*)',\s*'(direct|hop)',\s*'(\[[^']*\])'::jsonb,\s*array\[([^\]]*)\],\s*(null|'[^']*'),\s*(null|'[^']*'),\s*(true|false),\s*(true|false)\s*\)/g;

function parseSqlRegistry(sql: string): SqlRegistryRow[] {
  const block = sql.match(
    /insert\s+into\s+public\.tenant_data_tables\s*\([\s\S]*?\)\s*values([\s\S]*?)on\s+conflict/i,
  );
  expect(block).not.toBeNull();

  const rows: SqlRegistryRow[] = [];
  let match: RegExpExecArray | null;
  REGISTRY_ROW_RE.lastIndex = 0;
  while ((match = REGISTRY_ROW_RE.exec(block![1])) !== null) {
    rows.push({
      tableName: match[1],
      scopeKind: match[2],
      hopChain: JSON.parse(match[3]) as string[],
      primaryKey: match[4]
        .split(",")
        .map((column) => column.trim().replace(/^'|'$/g, ""))
        .filter((column) => column.length > 0),
      createdAtColumn: match[5] === "null" ? null : match[5].slice(1, -1),
      softDeleteColumn: match[6] === "null" ? null : match[6].slice(1, -1),
      retentionManaged: match[7] === "true",
      erasureManaged: match[8] === "true",
    });
  }
  return rows;
}

describe("Req 11.6: at-rest encryption", () => {
  test("the migration installs the encryption extensions and the inventory", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/create schema if not exists extensions/i);
    expect(sql).toMatch(/pgsodium/i);
    expect(sql).toMatch(/pgcrypto/i);
    expect(sql).toMatch(/create table if not exists public\.encryption_inventory/i);
    expect(sql).toMatch(/public\.encrypt_sensitive_text/i);
    expect(sql).toMatch(/public\.decrypt_sensitive_text/i);
  });

  test("the inventory covers exactly the four sensitive tables", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);
    const block = sql.match(
      /insert\s+into\s+public\.encryption_inventory[\s\S]*?values([\s\S]*?)on\s+conflict/i,
    );
    expect(block).not.toBeNull();

    const tables = [...block![1].matchAll(/\(\s*'([a-z_]+)'/g)].map((m) => m[1]);
    expect(tables.sort()).toEqual(
      ["improvement_signals", "leads", "messages", "prospects"].sort(),
    );
  });
});

describe("Req 11.5: consent gate at the database level", () => {
  test("the migration installs the consent trigger on messages", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/create or replace function public\.messages_require_lead_consent/i);
    expect(sql).toMatch(/trg_messages_lead_consent/i);
    expect(sql).toMatch(/consent_given/i);
    expect(sql).toMatch(/unsubscribed/i);
    expect(sql).toMatch(/Consent required \(403\)/);
  });
});

describe("Req 11.2 / 11.3: tenant data registry", () => {
  test("the SQL registry and the TypeScript registry are identical", () => {
    const sqlRows = [
      ...parseSqlRegistry(readMigration(COMPLIANCE_MIGRATION)),
      ...parseSqlRegistry(readMigration(OR_PRIVACY_MIGRATION)),
      ...parseSqlRegistry(readMigration("20261129130000_or_sync_lifecycle.sql")),
      ...parseSqlRegistry(readMigration("20261129140000_or_async_queue.sql")),
      ...parseSqlRegistry(readMigration(IMPROVEMENT_FEEDBACK_MIGRATION)),
    ].sort((a, b) => a.tableName.localeCompare(b.tableName));

    expect(sqlRows).toHaveLength(TENANT_DATA_TABLES.length);
    expect(sqlRows.length).toBeGreaterThan(0);

    const registry = [...TENANT_DATA_TABLES].sort((a, b) => a.tableName.localeCompare(b.tableName));
    for (const [index, table] of registry.entries()) {
      const row = sqlRows[index];
      expect(row.tableName).toBe(table.tableName);
      expect(row.scopeKind).toBe(table.scopeKind);
      expect(row.hopChain).toEqual(table.hopChain);
      expect(row.primaryKey).toEqual(table.primaryKey);
      expect(row.createdAtColumn).toBe(table.createdAtColumn);
      expect(row.softDeleteColumn).toBe(table.softDeleteColumn);
      expect(row.retentionManaged).toBe(table.retentionManaged);
      expect(row.erasureManaged).toBe(table.erasureManaged);
    }
  });

  test("every erasure managed table can be staged", () => {
    // A table without a soft-delete column cannot be staged: the erasure flow
    // would have to remove it during the request, which destroys the data
    // before the 30 day deadline.
    for (const table of TENANT_DATA_TABLES) {
      if (!table.erasureManaged) continue;
      expect(table.softDeleteColumn).toBe("deleted_at");
    }
  });

  test("the composite keys are recorded for the tables that have no id", () => {
    const byName = new Map(TENANT_DATA_TABLES.map((table) => [table.tableName, table]));
    expect(byName.get("workspace_team_members")?.primaryKey).toEqual([
      "team_id",
      "user_id",
    ]);
    expect(byName.get("workspace_usage_limits")?.primaryKey).toEqual([
      "workspace_id",
      "scope_type",
      "scope_id",
    ]);
    expect(byName.get("tenant_customizations")?.primaryKey).toEqual(["workspace_id"]);
  });

  test("the registry covers the four encrypted tables", () => {
    const names = TENANT_DATA_TABLES.map((table) => table.tableName);
    expect(names).toContain("leads");
    expect(names).toContain("messages");
    expect(names).toContain("prospects");
    expect(names).toContain("improvement_signals");
  });

  test("every table with a soft delete column has the column in the migration", () => {
    const sql = [COMPLIANCE_MIGRATION, OR_PRIVACY_MIGRATION, "20261129130000_or_sync_lifecycle.sql", "20261129140000_or_async_queue.sql", IMPROVEMENT_FEEDBACK_MIGRATION].map(readMigration).join("\n");
    for (const table of TENANT_DATA_TABLES) {
      if (!table.softDeleteColumn) continue;
      if (table.tableName.startsWith("or_")) {
        const createStatement = sql.match(
          new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?public\\.${table.tableName}\\s*\\(([\\s\\S]*?)\\n\\);`, "i"),
        );
        expect(createStatement?.[1]).toMatch(/deleted_at\s+timestamptz/i);
        continue;
      }
      const statement = sql.match(
        new RegExp(
          `alter\\s+table\\s+(public\\.)?${table.tableName}\\s+add\\s+column\\s+if\\s+not\\s+exists\\s+deleted_at`,
          "i",
        ),
      );
      // continuity_memory already carried deleted_at before this migration.
      if (table.tableName === "continuity_memory") {
        expect(table.softDeleteColumn).toBe("deleted_at");
        continue;
      }
      if (statement) continue;
      const createStatement = sql.match(
        new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?public\\.${table.tableName}\\s*\\(([\\s\\S]*?)\\n\\);`, "i"),
      );
      expect(createStatement?.[1]).toMatch(/deleted_at\s+timestamptz/i);
    }
  });

  test("the erasure migration hides staged rows with restrictive RLS policies", () => {
    const sql = readMigration(ERASURE_VISIBILITY_MIGRATION);

    expect(sql).toMatch(/as\s+restrictive\s+for\s+all\s+to\s+anon,\s*authenticated/i);
    expect(sql).toMatch(/using\s*\(\s*deleted_at\s+is\s+null\s*\)/i);
    expect(sql).toMatch(/with\s+check\s*\(\s*deleted_at\s+is\s+null\s*\)/i);
    expect(sql).toMatch(/where\s+erasure_managed\s*=\s*true/i);
    for (const table of TENANT_DATA_TABLES) {
      if (!table.erasureManaged) continue;
      expect(table.softDeleteColumn).toBe("deleted_at");
      expect(sql).toContain("where erasure_managed = true");
    }
    expect(sql).toMatch(/create\s+policy\s+erasure_hide_staged_rows[\s\S]*?\bto\s+anon,\s*authenticated/i);
  });
});

describe("Req 11.3: right to erasure storage", () => {
  test("the migration creates the erasure request and queue tables", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/create table if not exists public\.erasure_requests/i);
    expect(sql).toMatch(/create table if not exists public\.erasure_queue/i);
    expect(sql).toMatch(/hard_delete_due_at/i);
    expect(sql).toMatch(/confirmation_email/i);
    expect(sql).toMatch(/confirmation_sent_at/i);
  });

  test("both erasure tables have row level security enabled", () => {
    const sql = readMigration(COMPLIANCE_MIGRATION);

    expect(sql).toMatch(/alter\s+table\s+public\.erasure_requests\s+enable\s+row\s+level\s+security/i);
    expect(sql).toMatch(/alter\s+table\s+public\.erasure_queue\s+enable\s+row\s+level\s+security/i);
    expect(sql).toMatch(/create\s+policy\s+"?erasure_requests_insert"?/i);
    expect(sql).toMatch(/create\s+policy\s+"?erasure_queue_select"?/i);
  });

  test("only one active request can exist and confirmation timestamps match audit delivery", () => {
    const sql = readMigration(ERASURE_RELIABILITY_MIGRATION);

    expect(sql).toMatch(/create unique index if not exists idx_erasure_one_active_per_workspace/i);
    expect(sql).toMatch(/where status in \('requested', 'soft_deleted'\)/i);
    expect(sql).toMatch(/add column if not exists confirmation_recorded_at/i);
    expect(sql).toMatch(/confirmation_sent_at/i);
  });
});

describe("the compliance routes", () => {
  test("every protected cron route is registered with its canonical schedule", () => {
    const config = JSON.parse(
      readRepoFile("apps", "web", "vercel.json"),
    ) as { crons: Array<{ path: string; schedule: string }> };
    const registered = new Map(config.crons.map((cron) => [cron.path, cron.schedule]));

    expect(registered).toEqual(
      new Map([
        ["/api/cron/data-retention-cleanup", CRON_SCHEDULES.dataRetentionCleanup],
        ["/api/cron/erasure-completion", CRON_SCHEDULES.erasureCompletion],
        ["/api/cron/hard-delete-embeddings", CRON_SCHEDULES.hardDeleteEmbeddings],
        ["/api/cron/proactive-insights", CRON_SCHEDULES.proactiveInsights],
        ["/api/cron/weekly-analysis", CRON_SCHEDULES.weeklyAnalysis],
        ["/api/cron/weekly-summary", CRON_SCHEDULES.weeklySummary],
      ]),
    );
  });

  test("the retention cron runs monthly and is protected by CRON_SECRET", () => {
    const source = readRepoFile(
      "apps",
      "web",
      "src",
      "app",
      "api",
      "cron",
      "data-retention-cleanup",
      "route.ts",
    );

    expect(CRON_SCHEDULES.dataRetentionCleanup).toBe("0 4 1 * *");
    expect(source).toMatch(/process\.env\.CRON_SECRET/);
    expect(source).toMatch(/authorization/);
    expect(source).toMatch(/status: 401/);
    expect(source).toMatch(/runtime = "nodejs"/);
    expect(source).toMatch(/dynamic = "force-dynamic"/);
    expect(source).toMatch(/DATA_RETENTION_PURGED/);
  });

  test("the erasure completion cron records the written confirmation", () => {
    const source = readRepoFile(
      "apps",
      "web",
      "src",
      "app",
      "api",
      "cron",
      "erasure-completion",
      "route.ts",
    );

    expect(CRON_SCHEDULES.erasureCompletion).toBe("0 5 * * *");
    expect(source).toMatch(/process\.env\.CRON_SECRET/);
    expect(source).toMatch(/status: 401/);
    expect(source).toMatch(/buildErasureConfirmation/);
    expect(source).toMatch(/sender\.send\(confirmation\)/);
    expect(source).toMatch(/markConfirmationRecorded/);

    const adapter = readRepoFile(
      "apps",
      "web",
      "src",
      "lib",
      "compliance",
      "compliance-server.ts",
    );
    expect(adapter).toMatch(/DATA_ERASURE_COMPLETED/);
  });

  test("the erasure endpoint authenticates, authorises and answers 202", () => {
    const source = readRepoFile(
      "apps",
      "web",
      "src",
      "app",
      "api",
      "workspace",
      "[id]",
      "erasure",
      "route.ts",
    );

    expect(source).toMatch(/auth\.getUser\(\)/);
    expect(source).toMatch(/status: 401/);
    expect(source).toMatch(/status: 403/);
    expect(source).toMatch(/status: 202/);
    expect(source).toMatch(/workspace_members/);
    expect(source).toMatch(/DATA_ERASURE_REQUESTED/);
  });
});

describe("Req 11.5: the customer-communication pack declares the consent gate", () => {
  test("the playbook carries a consent operating rule and a matching prohibition", () => {
    const playbook = readRepoFile(
      "packages",
      "skill-packs",
      "customer-communication",
      "playbooks",
      "main.md",
    );

    expect(playbook).toMatch(/6\. \*\*Consent gate before any external send\.\*\*/);
    expect(playbook).toMatch(/consent_given = true`/);
    expect(playbook).toMatch(/MUST reject the send immediately/);
    expect(playbook).toMatch(/unsubscribed/);
    expect(playbook).toMatch(/recorded in the audit trail/);
    expect(playbook).toMatch(
      /- Send, schedule, or enqueue a reply to a lead whose `consent_given` is not/,
    );
  });

  test("the acceptance criteria pin the consent gate as a critical criterion", () => {
    const raw = readRepoFile(
      "packages",
      "skill-packs",
      "customer-communication",
      "acceptance-criteria.json",
    );
    const criteria = JSON.parse(raw) as {
      criteria: Array<{
        id: string;
        requirement: string;
        statement: string;
        check: string;
        critical: boolean;
      }>;
    };

    const consent = criteria.criteria.find((entry) => entry.requirement === "11.5");
    expect(consent).toBeDefined();
    expect(consent?.id).toBe("AC-CC-06");
    expect(consent?.check).toBe("consent-gate assertion");
    expect(consent?.critical).toBe(true);
    expect(consent?.statement).toMatch(/consent_given = true/);
  });
});
