// Property 16 — tenant data isolation (Req 7.7, 11.1)
// Task 1.7 — Professional AI Harness
//
// No live database is available in this environment (no Docker, no local
// Supabase stack), so — following the convention of
// src/app/api/__tests__/trace-rls.test.ts — the row level security
// policies are parsed statically out of the migration SQL and their
// semantics are simulated over randomly generated tenants, memberships
// and rows.
//
// The SQL is the source of truth: the parser below extracts the scope of
// every live policy, the static expectations pin the intended shape, and
// the property test then proves that a reader never sees a row belonging
// to a workspace they are not a member of.
import { describe, it, expect } from "vitest";
import * as fc from "fast-check";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const FC_SEED = process.env.FC_SEED ? Number(process.env.FC_SEED) : undefined;
const REPO_ROOT = path.resolve(process.cwd(), "..", "..");
const MIGRATIONS_DIR = path.join(REPO_ROOT, "supabase", "migrations");

/** The six Phase 1 migrations of this plan, in apply order. */
const PHASE_ONE_MIGRATIONS = [
  "20261014000004_skill_packs_registry.sql",
  "20261014000005_teams_audit_limits.sql",
  "20261015000000_continuity_memory.sql",
  "20261015000001_integrations_improvement.sql",
  "20261016000000_white_label.sql",
  "20261016000001_rls_policies.sql",
];

type PolicyCommand = "select" | "insert" | "update" | "delete" | "all";
type PolicyRole = "authenticated" | "service_role" | "public";

type Policy = {
  name: string;
  table: string;
  command: PolicyCommand;
  role: PolicyRole;
  using: string | null;
  withCheck: string | null;
};

type Scope =
  | { kind: "global"; visibleToAuthenticated: boolean }
  | { kind: "direct"; column: string; roles: string[] | null }
  | {
      kind: "parent";
      column: string;
      parentTable: string;
      parentIdColumn: string;
      parentWorkspaceColumn: string;
      roles: string[] | null;
    }
  | { kind: "startup" }
  | { kind: "unknown"; expression: string };

// ── SQL parsing ─────────────────────────────────────────────────────────────

const CREATE_POLICY_RE =
  /create\s+policy\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|([a-z_][a-z0-9_]*))\s+on\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*([\s\S]*?);/gi;
const DROP_POLICY_RE =
  /drop\s+policy\s+(?:if\s+exists\s+)?(?:"([^"]+)"|([a-z_][a-z0-9_]*))\s+on\s+(?:public\.)?([a-z_][a-z0-9_]*)\s*;/gi;
const ENABLE_RLS_RE =
  /alter\s+table\s+(?:if\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)\s+enable\s+row\s+level\s+security\s*;/gi;
const CREATE_TABLE_RE =
  /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?([a-z_][a-z0-9_]*)/gi;

const IS_WORKSPACE_MEMBER_RE = /^is_workspace_member\(([a-z_][a-z0-9_]*)\)$/;
const WORKSPACE_ROLE_RE =
  /^workspace_role\(([a-z_][a-z0-9_]*)\) in \(([^)]*)\)$/;
const STARTUP_SCOPED_RE =
  /^([a-z_][a-z0-9_]*) in \(select [a-z]+\.id from [a-z_][a-z0-9_]* [a-z]+ where .* or [a-z]+\.owner_id = \(select auth\.uid\(\)\)\)$/;

const ROLE_CLAUSE = "((?: and role (?:in \\([^)]*\\)|= '[a-z]+'))?)";
const DIRECT_SCOPE_RE = new RegExp(
  "^([a-z_][a-z0-9_]*) in \\(select workspace_id from workspace_members " +
    "where user_id = auth\\.uid\\(\\)" +
    ROLE_CLAUSE +
    "\\)$"
);
const PARENT_SUBQUERY_SCOPE_RE = new RegExp(
  "^([a-z_][a-z0-9_]*) in \\(select ([a-z_][a-z0-9_]*) from " +
    "([a-z_][a-z0-9_]*) where ([a-z_][a-z0-9_]*) in " +
    "\\(select workspace_id from workspace_members " +
    "where user_id = auth\\.uid\\(\\)\\)\\)$"
);
const PARENT_JOIN_SCOPE_RE = new RegExp(
  "^([a-z_][a-z0-9_]*) in \\(select ([a-z]+)\\.id from " +
    "([a-z_][a-z0-9_]*) ([a-z]+) inner join workspace_members ([a-z]+) " +
    "on \\5\\.([a-z_][a-z0-9_]*) = \\4\\.([a-z_][a-z0-9_]*) " +
    "where \\5\\.user_id = auth\\.uid\\(\\)\\)$"
);

function normalizeSql(sql: string): string {
  return sql
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/;$/, "")
    .replace(/\(\s+/g, "(")
    .replace(/\s+\)/g, ")");
}

function parseRoleClause(clause: string | undefined): string[] | null {
  if (!clause) return null;
  const listMatch = clause.match(/in \(([^)]*)\)/);
  if (listMatch) {
    return listMatch[1]
      .split(",")
      .map((role) => role.trim().replace(/'/g, ""))
      .filter((role) => role.length > 0);
  }
  const singleMatch = clause.match(/= '([a-z]+)'/);
  return singleMatch ? [singleMatch[1]] : null;
}

function classifyScope(expression: string): Scope {
  const expr = normalizeSql(expression);
  if (expr === "true") return { kind: "global", visibleToAuthenticated: true };
  if (expr === "auth.uid() is not null") {
    return { kind: "global", visibleToAuthenticated: true };
  }
  if (expr === "auth.role() = 'service_role'") {
    return { kind: "global", visibleToAuthenticated: false };
  }

  const memberMatch = expr.match(IS_WORKSPACE_MEMBER_RE);
  if (memberMatch) {
    return { kind: "direct", column: memberMatch[1], roles: null };
  }

  const roleMatch = expr.match(WORKSPACE_ROLE_RE);
  if (roleMatch) {
    return {
      kind: "direct",
      column: roleMatch[1],
      roles: roleMatch[2]
        .split(",")
        .map((role) => role.trim().replace(/'/g, ""))
        .filter((role) => role.length > 0),
    };
  }

  const directMatch = expr.match(DIRECT_SCOPE_RE);
  if (directMatch) {
    return {
      kind: "direct",
      column: directMatch[1],
      roles: parseRoleClause(directMatch[2]),
    };
  }

  const parentSubMatch = expr.match(PARENT_SUBQUERY_SCOPE_RE);
  if (parentSubMatch) {
    return {
      kind: "parent",
      column: parentSubMatch[1],
      parentTable: parentSubMatch[3],
      parentIdColumn: parentSubMatch[2],
      parentWorkspaceColumn: parentSubMatch[4],
      roles: null,
    };
  }

  const parentJoinMatch = expr.match(PARENT_JOIN_SCOPE_RE);
  if (parentJoinMatch) {
    return {
      kind: "parent",
      column: parentJoinMatch[1],
      parentTable: parentJoinMatch[3],
      parentIdColumn: "id",
      parentWorkspaceColumn: parentJoinMatch[7],
      roles: null,
    };
  }

  if (STARTUP_SCOPED_RE.test(expr)) return { kind: "startup" };

  return { kind: "unknown", expression: expr };
}

function firstExpressionIndex(body: string): number {
  const usingMatch = /\busing\b/i.exec(body);
  const checkMatch = /\bwith\s+check\b/i.exec(body);
  const indices = [usingMatch?.index, checkMatch?.index].filter(
    (value): value is number => value !== undefined
  );
  return indices.length > 0 ? Math.min(...indices) : body.length;
}

function extractExpression(
  body: string,
  keyword: "using" | "with check"
): string | null {
  const pattern = keyword === "using" ? /\busing\b/i : /\bwith\s+check\b/i;
  const match = pattern.exec(body);
  if (!match) return null;
  const open = body.indexOf("(", match.index);
  if (open === -1) return null;
  let depth = 0;
  for (let index = open; index < body.length; index += 1) {
    const char = body[index];
    if (char === "(") depth += 1;
    else if (char === ")") {
      depth -= 1;
      if (depth === 0) return body.slice(open + 1, index);
    }
  }
  return null;
}

function parsePolicy(name: string, table: string, body: string): Policy {
  const commandMatch = /\bfor\s+(select|insert|update|delete|all)\b/i.exec(body);
  const command = (
    commandMatch ? commandMatch[1].toLowerCase() : "all"
  ) as PolicyCommand;
  const header = body.slice(0, firstExpressionIndex(body));
  const roleMatch = /\bto\s+([a-z_]+)\b/i.exec(header);
  const role = (
    roleMatch ? roleMatch[1].toLowerCase() : "public"
  ) as PolicyRole;
  return {
    name,
    table,
    command,
    role,
    using: extractExpression(body, "using"),
    withCheck: extractExpression(body, "with check"),
  };
}

type ParsedMigrations = {
  policies: Map<string, Policy>;
  rlsEnabled: Set<string>;
  createdTables: Set<string>;
};

function parseMigrations(files: string[]): ParsedMigrations {
  const policies = new Map<string, Policy>();
  const rlsEnabled = new Set<string>();
  const createdTables = new Set<string>();

  for (const file of files) {
    const fullPath = path.join(MIGRATIONS_DIR, file);
    if (!existsSync(fullPath)) {
      throw new Error(`missing migration file: ${fullPath}`);
    }
    const sql = readFileSync(fullPath, "utf8");

    CREATE_TABLE_RE.lastIndex = 0;
    let tableMatch = CREATE_TABLE_RE.exec(sql);
    while (tableMatch) {
      createdTables.add(tableMatch[1]);
      tableMatch = CREATE_TABLE_RE.exec(sql);
    }

    ENABLE_RLS_RE.lastIndex = 0;
    let rlsMatch = ENABLE_RLS_RE.exec(sql);
    while (rlsMatch) {
      rlsEnabled.add(rlsMatch[1]);
      rlsMatch = ENABLE_RLS_RE.exec(sql);
    }

    const events: Array<{ index: number; apply: () => void }> = [];

    CREATE_POLICY_RE.lastIndex = 0;
    let createMatch = CREATE_POLICY_RE.exec(sql);
    while (createMatch) {
      const name = createMatch[1] ?? createMatch[2];
      const table = createMatch[3];
      const body = createMatch[4];
      const index = createMatch.index;
      events.push({
        index,
        apply: () => {
          policies.set(`${table}.${name}`, parsePolicy(name, table, body));
        },
      });
      createMatch = CREATE_POLICY_RE.exec(sql);
    }

    DROP_POLICY_RE.lastIndex = 0;
    let dropMatch = DROP_POLICY_RE.exec(sql);
    while (dropMatch) {
      const name = dropMatch[1] ?? dropMatch[2];
      const table = dropMatch[3];
      const index = dropMatch.index;
      events.push({
        index,
        apply: () => {
          policies.delete(`${table}.${name}`);
        },
      });
      dropMatch = DROP_POLICY_RE.exec(sql);
    }

    events.sort((left, right) => left.index - right.index);
    for (const event of events) event.apply();
  }

  return { policies, rlsEnabled, createdTables };
}

const parsed = parseMigrations(PHASE_ONE_MIGRATIONS);

/** Tables these migrations touch but do not create (owned by older work). */
const foreignTables = new Set<string>();
for (const policy of parsed.policies.values()) {
  if (!parsed.createdTables.has(policy.table)) {
    foreignTables.add(policy.table);
  }
}

/** The read scope of a table, as derived from its live policies. */
function readScopeFor(table: string): Scope | null {
  const applicable = [...parsed.policies.values()].filter(
    (policy) =>
      policy.table === table &&
      (policy.command === "select" || policy.command === "all") &&
      (policy.role === "authenticated" || policy.role === "public") &&
      policy.using !== null
  );
  const scopes = applicable.map((policy) =>
    classifyScope(policy.using as string)
  );

  if (scopes.some((scope) => scope.kind === "global" && scope.visibleToAuthenticated)) {
    return { kind: "global", visibleToAuthenticated: true };
  }

  const tenantScopes = scopes.filter(
    (scope) => scope.kind === "direct" || scope.kind === "parent"
  );
  if (tenantScopes.length === 0) return null;
  if (tenantScopes.length > 1) {
    throw new Error(
      `table ${table} has ${tenantScopes.length} tenant scopes; the ` +
        `migration must expose exactly one read predicate`
    );
  }
  return tenantScopes[0];
}

const readScopes = new Map<string, Scope>();
for (const table of parsed.createdTables) {
  const scope = readScopeFor(table);
  if (scope) readScopes.set(table, scope);
}

/**
 * The intended shape of every tenant scoped table, pinned independently of
 * the parser so that a drifting migration fails the test.
 */
const EXPECTED_TENANT_SCOPE: Record<
  string,
  {
    column: string;
    via?: { table: string; idColumn: string; workspaceColumn: string };
  }
> = {
  workspace_pack_settings: { column: "workspace_id" },
  workspace_teams: { column: "workspace_id" },
  workspace_team_members: {
    column: "team_id",
    via: {
      table: "workspace_teams",
      idColumn: "id",
      workspaceColumn: "workspace_id",
    },
  },
  audit_trail: { column: "workspace_id" },
  workspace_usage_limits: { column: "workspace_id" },
  continuity_memory: { column: "workspace_id" },
  webhook_subscriptions: { column: "workspace_id" },
  webhook_deliveries: {
    column: "subscription_id",
    via: {
      table: "webhook_subscriptions",
      idColumn: "id",
      workspaceColumn: "workspace_id",
    },
  },
  api_keys: { column: "workspace_id" },
  api_access_log: {
    column: "api_key_id",
    via: {
      table: "api_keys",
      idColumn: "id",
      workspaceColumn: "workspace_id",
    },
  },
  improvement_signals: { column: "workspace_id" },
  tenant_customizations: { column: "workspace_id" },
};

const EXPECTED_GLOBAL_TABLES = ["playbook_versions", "skill_packs"];

// ── Simulated world ─────────────────────────────────────────────────────────

const USERS = ["u0", "u1", "u2"];
const WORKSPACES = ["w0", "w1", "w2", "w3"];
const TEAM_IDS = ["team0", "team1", "team2", "team3"];
const SUBSCRIPTION_IDS = ["sub0", "sub1", "sub2", "sub3"];
const API_KEY_IDS = ["key0", "key1", "key2", "key3"];
const FOREIGN_IDS = ["x0", "x1", "x2", "x3"];

type Membership = { user: string; workspace: string; role: string };
type ParentRow = { id: string; workspace_id: string };
type World = {
  memberships: Membership[];
  memberKeys: Set<string>;
  parentRows: Record<string, ParentRow[]>;
  rows: Record<string, string[]>;
};

type RawWorld = {
  memberships: Membership[];
  teams: Array<{ id: number; workspace: string }>;
  subscriptions: Array<{ id: number; workspace: string }>;
  apiKeys: Array<{ id: number; workspace: string }>;
  scopes: string[];
};

const worldArbitrary = fc.record({
  memberships: fc.array(
    fc.record({
      user: fc.constantFrom(...USERS),
      workspace: fc.constantFrom(...WORKSPACES),
      role: fc.constantFrom("owner", "admin", "manager", "member", "viewer"),
    }),
    { maxLength: 10 }
  ),
  teams: fc.array(
    fc.record({
      id: fc.integer({ min: 0, max: 3 }),
      workspace: fc.constantFrom(...WORKSPACES),
    }),
    { maxLength: 4 }
  ),
  subscriptions: fc.array(
    fc.record({
      id: fc.integer({ min: 0, max: 3 }),
      workspace: fc.constantFrom(...WORKSPACES),
    }),
    { maxLength: 4 }
  ),
  apiKeys: fc.array(
    fc.record({
      id: fc.integer({ min: 0, max: 3 }),
      workspace: fc.constantFrom(...WORKSPACES),
    }),
    { maxLength: 4 }
  ),
  scopes: fc.array(
    fc.constantFrom(
      ...WORKSPACES,
      ...TEAM_IDS,
      ...SUBSCRIPTION_IDS,
      ...API_KEY_IDS,
      ...FOREIGN_IDS
    ),
    { maxLength: 12 }
  ),
});

function buildWorld(raw: RawWorld): World {
  const memberships: Membership[] = [];
  const seen = new Set<string>();
  for (const membership of raw.memberships) {
    const key = `${membership.user}|${membership.workspace}`;
    if (seen.has(key)) continue;
    seen.add(key);
    memberships.push(membership);
  }

  const parentRows: Record<string, ParentRow[]> = {
    workspace_teams: raw.teams.map((team) => ({
      id: TEAM_IDS[team.id],
      workspace_id: team.workspace,
    })),
    webhook_subscriptions: raw.subscriptions.map((subscription) => ({
      id: SUBSCRIPTION_IDS[subscription.id],
      workspace_id: subscription.workspace,
    })),
    api_keys: raw.apiKeys.map((key) => ({
      id: API_KEY_IDS[key.id],
      workspace_id: key.workspace,
    })),
  };

  const rows: Record<string, string[]> = {};
  for (const table of Object.keys(EXPECTED_TENANT_SCOPE)) {
    rows[table] = raw.scopes;
  }

  return { memberships, memberKeys: seen, parentRows, rows };
}

function isMember(world: World, user: string, workspace: string): boolean {
  return world.memberKeys.has(`${user}|${workspace}`);
}

/** The workspace that owns a row, or null when the row cannot be resolved. */
function resolveOwner(
  scope: Scope,
  scopeValue: string,
  world: World
): string | null {
  if (scope.kind === "direct") {
    return WORKSPACES.includes(scopeValue) ? scopeValue : null;
  }
  if (scope.kind === "parent") {
    const parent = (world.parentRows[scope.parentTable] ?? []).find(
      (row) => row.id === scopeValue
    );
    if (!parent) return null;
    const workspace = (parent as Record<string, string>)[
      scope.parentWorkspaceColumn
    ];
    return workspace ?? null;
  }
  return null;
}

/** Row level security decision for a read of one row. */
function evaluateRead(
  scope: Scope,
  scopeValue: string,
  user: string,
  world: World
): boolean {
  if (scope.kind === "global") return scope.visibleToAuthenticated;
  if (scope.kind !== "direct" && scope.kind !== "parent") return false;
  const owner = resolveOwner(scope, scopeValue, world);
  if (owner === null) return false;
  const membership = world.memberships.find(
    (candidate) =>
      candidate.user === user && candidate.workspace === owner
  );
  if (!membership) return false;
  if (scope.roles && !scope.roles.includes(membership.role)) return false;
  return true;
}

/** The scope value that points at a row owned by the given workspace. */
function scopeValueForWorkspace(
  scope: Scope,
  workspace: string,
  world: World
): string | null {
  if (scope.kind === "direct") return workspace;
  if (scope.kind === "parent") {
    const parent = (world.parentRows[scope.parentTable] ?? []).find(
      (row) => row.workspace_id === workspace
    );
    return parent ? parent.id : null;
  }
  return null;
}

// ── Tests ───────────────────────────────────────────────────────────────────

describe("Property 16 — tenant data isolation", () => {
  it("enables row level security on every table these migrations create", () => {
    const unprotected = [...parsed.createdTables].filter(
      (table) => !parsed.rlsEnabled.has(table)
    );
    expect(unprotected).toEqual([]);
  });

  it("parses every policy expression into a known shape", () => {
    const unknown: string[] = [];
    for (const policy of parsed.policies.values()) {
      for (const expression of [policy.using, policy.withCheck]) {
        if (expression === null) continue;
        const scope = classifyScope(expression);
        if (scope.kind === "unknown") unknown.push(scope.expression);
      }
    }
    expect(unknown).toEqual([]);
  });

  it("touches only its own tables plus the Apollo research context", () => {
    expect([...foreignTables].sort()).toEqual(["prospects"]);
  });

  it("classifies exactly the expected tenant scoped tables", () => {
    const tenantTables = [...readScopes.entries()]
      .filter(([, scope]) => scope.kind === "direct" || scope.kind === "parent")
      .map(([table]) => table)
      .sort();
    expect(tenantTables).toEqual(
      Object.keys(EXPECTED_TENANT_SCOPE).sort()
    );
  });

  it("classifies exactly the expected globally readable tables", () => {
    const globalTables = [...readScopes.entries()]
      .filter(
        ([, scope]) =>
          scope.kind === "global" && scope.visibleToAuthenticated
      )
      .map(([table]) => table)
      .sort();
    expect(globalTables).toEqual([...EXPECTED_GLOBAL_TABLES].sort());
  });

  it("derives the intended scope column and parent hop for every tenant table", () => {
    for (const [table, expected] of Object.entries(EXPECTED_TENANT_SCOPE)) {
      const scope = readScopes.get(table);
      expect(scope).toBeDefined();
      if (!scope || (scope.kind !== "direct" && scope.kind !== "parent")) {
        throw new Error(`table ${table} is not tenant scoped`);
      }
      expect(scope.column).toBe(expected.column);
      if (expected.via) {
        expect(scope.kind).toBe("parent");
        if (scope.kind !== "parent") throw new Error("unreachable");
        expect(scope.parentTable).toBe(expected.via.table);
        expect(scope.parentIdColumn).toBe(expected.via.idColumn);
        expect(scope.parentWorkspaceColumn).toBe(expected.via.workspaceColumn);
      } else {
        expect(scope.kind).toBe("direct");
      }
    }
  });

  it("never gates a read on a workspace role", () => {
    for (const [table, scope] of readScopes.entries()) {
      if (scope.kind === "direct" || scope.kind === "parent") {
        expect(scope.roles, table).toBeNull();
      }
    }
  });

  it("gives every tenant table a workspace scoped write policy", () => {
    for (const table of Object.keys(EXPECTED_TENANT_SCOPE)) {
      for (const policy of parsed.policies.values()) {
        if (policy.table !== table) continue;
        if (policy.command === "select") continue;
        const expressions = [policy.using, policy.withCheck].filter(
          (expression): expression is string => expression !== null
        );
        for (const expression of expressions) {
          const scope = classifyScope(expression);
          expect(
            scope.kind === "direct" || scope.kind === "parent",
            `${table}.${policy.name} (${policy.command}) is not workspace scoped`
          ).toBe(true);
        }
      }
    }
  });

  it("keeps audit_trail append only", () => {
    const commands = [...parsed.policies.values()]
      .filter((policy) => policy.table === "audit_trail")
      .map((policy) => policy.command)
      .sort();
    expect(commands).toEqual(["insert", "select"]);
  });

  it("shows a member the rows of their own workspace only", () => {
    const world = buildWorld({
      memberships: [{ user: "u0", workspace: "w0", role: "owner" }],
      teams: [
        { id: 0, workspace: "w0" },
        { id: 1, workspace: "w1" },
      ],
      subscriptions: [
        { id: 0, workspace: "w0" },
        { id: 1, workspace: "w1" },
      ],
      apiKeys: [
        { id: 0, workspace: "w0" },
        { id: 1, workspace: "w1" },
      ],
      scopes: ["w0", "w1", "team0", "sub0", "key0", "x0"],
    });

    for (const table of Object.keys(EXPECTED_TENANT_SCOPE)) {
      const scope = readScopes.get(table);
      if (!scope) throw new Error(`no read scope for ${table}`);

      const own = scopeValueForWorkspace(scope, "w0", world);
      expect(own, table).not.toBeNull();
      if (own === null) throw new Error("unreachable");
      expect(evaluateRead(scope, own, "u0", world), table).toBe(true);

      const other = scopeValueForWorkspace(scope, "w1", world);
      expect(other, table).not.toBeNull();
      if (other === null) throw new Error("unreachable");
      expect(evaluateRead(scope, other, "u0", world), table).toBe(false);

      expect(evaluateRead(scope, "x0", "u0", world), table).toBe(false);
    }
  });

  it("never leaks a row of a workspace the reader does not belong to (500 runs)", () => {
    fc.assert(
      fc.property(worldArbitrary, (raw) => {
        const world = buildWorld(raw);

        for (const user of USERS) {
          for (const table of Object.keys(EXPECTED_TENANT_SCOPE)) {
            const scope = readScopes.get(table);
            if (!scope) throw new Error(`no read scope for ${table}`);

            for (const scopeValue of world.rows[table]) {
              const visible = evaluateRead(scope, scopeValue, user, world);
              const owner = resolveOwner(scope, scopeValue, world);
              const owned = owner !== null && isMember(world, user, owner);

              if (visible) {
                expect(owner, table).not.toBeNull();
                if (owner === null) throw new Error("unreachable");
                expect(isMember(world, user, owner), table).toBe(true);
              }
              if (owned) expect(visible, table).toBe(true);
              if (owner === null) expect(visible, table).toBe(false);
            }

            for (const target of WORKSPACES) {
              const candidates = world.rows[table].filter(
                (scopeValue) =>
                  resolveOwner(scope, scopeValue, world) === target
              );
              const returned = candidates.filter((scopeValue) =>
                evaluateRead(scope, scopeValue, user, world)
              );
              if (!isMember(world, user, target)) {
                expect(returned, `${table} @ ${target}`).toHaveLength(0);
              }
              for (const scopeValue of returned) {
                expect(resolveOwner(scope, scopeValue, world)).toBe(target);
              }
            }
          }
        }
        return true;
      }),
      { numRuns: 500, seed: FC_SEED }
    );
  }, 60_000);
});
