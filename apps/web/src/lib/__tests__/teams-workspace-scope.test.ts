// The tenant scope of the teams store.
//
// The team member tables carry no workspace column, so the team is the only
// anchor that can prove the tenant. The store therefore has to check the team
// before it touches a member row, and every team query has to be scoped to the
// workspace.

import { describe, expect, it, vi } from "vitest";

// The store lives behind `import "server-only"`, which throws under vitest.
vi.mock("server-only", () => ({}));

import { createSupabaseTeamsStore } from "@/lib/workspace/workspace-server";

interface Filter {
  table: string;
  filters: Record<string, unknown>;
}

interface Write {
  table: string;
  operation: string;
}

const DEFAULT_ROWS: Record<string, Record<string, unknown>[]> = {
  workspace_teams: [{ id: "team-1", workspace_id: "ws-1" }],
  workspace_team_members: [{ team_id: "team-1", user_id: "user-1" }],
};

function fakeClient(rows: Record<string, Record<string, unknown>[]> = DEFAULT_ROWS) {
  const filters: Filter[] = [];
  const writes: Write[] = [];

  function builder(table: string) {
    const current: Record<string, unknown> = {};
    const query = {
      select: () => query,
      order: () => query,
      insert: () => {
        writes.push({ table, operation: "insert" });
        return query;
      },
      update: () => {
        writes.push({ table, operation: "update" });
        return query;
      },
      delete: () => {
        writes.push({ table, operation: "delete" });
        return query;
      },
      eq: (column: string, value: unknown) => {
        current[column] = value;
        filters.push({ table, filters: { ...current } });
        return query;
      },
      in: (column: string, value: unknown) => {
        current[column] = value;
        filters.push({ table, filters: { ...current } });
        return query;
      },
      maybeSingle: async () => {
        const match = (rows[table] ?? []).find((row) =>
          Object.entries(current).every(
            ([column, value]) => row[column] === value,
          ),
        );
        return { data: match ?? null, error: null };
      },
      single: async () => ({ data: { id: "team-1" }, error: null }),
      then: (
        resolve: (value: { data: unknown[]; error: null }) => unknown,
      ) =>
        Promise.resolve({
          data: (rows[table] ?? []).filter((row) =>
            Object.entries(current).every(
              ([column, value]) => row[column] === value,
            ),
          ),
          error: null,
        }).then(resolve),
    };
    return query;
  }

  const client = { from: (table: string) => builder(table) };

  return { client: client as never, filters, writes };
}

function filtersFor(
  recorded: Filter[],
  table: string,
  expected: Record<string, unknown>,
): Filter[] {
  return recorded.filter(
    (entry) =>
      entry.table === table &&
      Object.entries(expected).every(
        ([column, value]) => entry.filters[column] === value,
      ),
  );
}

describe("a team of another workspace cannot be touched", () => {
  const otherTenant = {
    workspace_teams: [{ id: "team-1", workspace_id: "ws-2" }],
    workspace_team_members: [],
  };

  it("refuses to add a member to a team of another workspace", async () => {
    const { client } = fakeClient(otherTenant);
    const store = createSupabaseTeamsStore(client);

    await expect(
      store.insertTeamMember("ws-1", {
        teamId: "team-1",
        userId: "user-1",
        role: "member",
        addedAt: new Date(0),
      }),
    ).rejects.toThrow(/not found in this workspace/);
  });

  it("refuses to remove a member from a team of another workspace", async () => {
    const { client } = fakeClient(otherTenant);
    const store = createSupabaseTeamsStore(client);

    await expect(
      store.deleteTeamMember("ws-1", "team-1", "user-1"),
    ).rejects.toThrow(/not found in this workspace/);
  });

  it("refuses to list the members of a team of another workspace", async () => {
    const { client } = fakeClient(otherTenant);
    const store = createSupabaseTeamsStore(client);

    await expect(store.listTeamMembers("ws-1", "team-1")).rejects.toThrow(
      /not found in this workspace/,
    );
  });

  it("never writes a member row of a team of another workspace", async () => {
    const { client, writes } = fakeClient(otherTenant);
    const store = createSupabaseTeamsStore(client);

    await store
      .insertTeamMember("ws-1", {
        teamId: "team-1",
        userId: "user-1",
        role: "member",
        addedAt: new Date(0),
      })
      .catch(() => undefined);

    expect(
      writes.filter((write) => write.table === "workspace_team_members"),
    ).toHaveLength(0);
  });
});

describe("a team of the workspace is reachable", () => {
  it("adds a member to a team of the same workspace", async () => {
    const { client, filters, writes } = fakeClient();
    const store = createSupabaseTeamsStore(client);

    await store.insertTeamMember("ws-1", {
      teamId: "team-1",
      userId: "user-1",
      role: "member",
      addedAt: new Date(0),
    });

    expect(
      filtersFor(filters, "workspace_teams", {
        id: "team-1",
        workspace_id: "ws-1",
      }),
    ).not.toHaveLength(0);
    expect(
      writes.filter((write) => write.table === "workspace_team_members"),
    ).not.toHaveLength(0);
  });
});

describe("every team query is scoped to the workspace", () => {
  it("scopes the update to the team and the workspace", async () => {
    const { client, filters } = fakeClient();
    const store = createSupabaseTeamsStore(client);

    await store.updateTeam("ws-1", "team-1", { name: "renamed" });

    expect(
      filtersFor(filters, "workspace_teams", {
        id: "team-1",
        workspace_id: "ws-1",
      }),
    ).not.toHaveLength(0);
  });

  it("scopes the delete to the team and the workspace", async () => {
    const { client, filters } = fakeClient();
    const store = createSupabaseTeamsStore(client);

    await store.deleteTeam("ws-1", "team-1");

    expect(
      filtersFor(filters, "workspace_teams", {
        id: "team-1",
        workspace_id: "ws-1",
      }),
    ).not.toHaveLength(0);
  });

  it("scopes the team list to the workspace", async () => {
    const { client, filters } = fakeClient();
    const store = createSupabaseTeamsStore(client);

    await store.listTeams("ws-1");

    expect(
      filtersFor(filters, "workspace_teams", { workspace_id: "ws-1" }),
    ).not.toHaveLength(0);
  });

  it("scopes the teams of a user to the workspace", async () => {
    const { client, filters } = fakeClient();
    const store = createSupabaseTeamsStore(client);

    await store.listTeamIdsForUser("ws-1", "user-1");

    expect(
      filtersFor(filters, "workspace_teams", { workspace_id: "ws-1" }),
    ).not.toHaveLength(0);
  });
});
