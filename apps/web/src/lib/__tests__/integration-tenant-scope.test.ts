// The tenant scope of the integration adapters.
//
// The adapters run with the service role, which bypasses the row level
// security. The scoping is therefore the responsibility of the code, and it
// is asserted here against a fake client that records the filters it received.

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  createSupabaseApiKeyStore,
  createSupabasePublicApiStore,
} from "@/lib/integration/integration-server";
import { PublicApiError } from "@/lib/integration/public-api";

type Row = Record<string, unknown>;

interface Recorded {
  table: string;
  filters: Record<string, unknown>;
}

function fakeClient(rows: Record<string, Row[]> = {}) {
  const recorded: Recorded[] = [];

  function query(table: string) {
    const filters: Record<string, unknown> = {};
    const builder = {
      select: () => builder,
      insert: () => builder,
      update: () => builder,
      eq: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      is: (column: string, value: unknown) => {
        filters[column] = value;
        return builder;
      },
      maybeSingle: async () => {
        recorded.push({ table, filters });
        const list = rows[table] ?? [];
        const match = list.find((row) =>
          Object.entries(filters).every(([column, value]) => row[column] === value),
        );
        return { data: match ?? null, error: null };
      },
      single: async () => {
        recorded.push({ table, filters });
        return {
          data: {
            id: "task-1",
            workspace_id: "ws-1",
            title: "a task",
            status: "active",
            progress: 0,
            created_at: new Date(0).toISOString(),
            completed_at: null,
          },
          error: null,
        };
      },
    };
    return builder;
  }

  return { client: { from: (table: string) => query(table) } as never, recorded };
}

describe("a session cannot reference the data of another tenant", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("rejects a startup of another workspace", async () => {
    const { client } = fakeClient({
      startups: [{ id: "startup-1", workspace_id: "ws-2" }],
    });
    const store = createSupabasePublicApiStore(client);

    await expect(
      store.insertTask({
        userId: "user-1",
        workspaceId: "ws-1",
        title: "a task",
        description: "",
        startupId: "startup-1",
      }),
    ).rejects.toThrow(PublicApiError);
  });

  it("rejects a startup that was staged for erasure", async () => {
    const { client } = fakeClient({
      startups: [{ id: "startup-1", workspace_id: "ws-1", deleted_at: "2026-01-01" }],
    });
    const store = createSupabasePublicApiStore(client);

    await expect(
      store.insertTask({
        userId: "user-1",
        workspaceId: "ws-1",
        title: "a task",
        description: "",
        startupId: "startup-1",
      }),
    ).rejects.toThrow(/startup not found/);
  });

  it("accepts a startup of the same workspace", async () => {
    const { client } = fakeClient({
      startups: [{ id: "startup-1", workspace_id: "ws-1", deleted_at: null }],
    });
    const store = createSupabasePublicApiStore(client);

    const session = await store.insertTask({
      userId: "user-1",
      workspaceId: "ws-1",
      title: "a task",
      description: "",
      startupId: "startup-1",
    });
    expect(session.id).toBe("task-1");
  });

  it("rejects a conversation of another user", async () => {
    const { client } = fakeClient({
      assistant_conversations: [{ id: "conv-1", user_id: "user-2" }],
    });
    const store = createSupabasePublicApiStore(client);

    await expect(
      store.insertTask({
        userId: "user-1",
        workspaceId: "ws-1",
        title: "a task",
        description: "",
        conversationId: "conv-1",
      }),
    ).rejects.toThrow(/conversation not found/);
  });

  it("accepts a conversation of the same user", async () => {
    const { client } = fakeClient({
      assistant_conversations: [{ id: "conv-1", user_id: "user-1" }],
    });
    const store = createSupabasePublicApiStore(client);

    const session = await store.insertTask({
      userId: "user-1",
      workspaceId: "ws-1",
      title: "a task",
      description: "",
      conversationId: "conv-1",
    });
    expect(session.id).toBe("task-1");
  });

  it("scopes the startup lookup to the workspace and to the live rows", async () => {
    const { client, recorded } = fakeClient({
      startups: [{ id: "startup-1", workspace_id: "ws-1", deleted_at: null }],
    });
    const store = createSupabasePublicApiStore(client);
    await store.insertTask({
      userId: "user-1",
      workspaceId: "ws-1",
      title: "a task",
      description: "",
      startupId: "startup-1",
    });

    const lookup = recorded.find((entry) => entry.table === "startups");
    expect(lookup?.filters).toMatchObject({
      id: "startup-1",
      workspace_id: "ws-1",
      deleted_at: null,
    });
  });
});

describe("a staged credential never authenticates", () => {
  it("skips the staged api keys when it looks a prefix up", async () => {
    const { client, recorded } = fakeClient();
    const store = createSupabaseApiKeyStore(client);
    await store.findByPrefix("ak_live_");
    expect(recorded[0]?.filters).toMatchObject({
      key_prefix: "ak_live_",
      deleted_at: null,
    });
  });

  it("skips the staged api keys when it looks an id up", async () => {
    const { client, recorded } = fakeClient();
    const store = createSupabaseApiKeyStore(client);
    await store.findById("key-1");
    expect(recorded[0]?.filters).toMatchObject({
      id: "key-1",
      deleted_at: null,
    });
  });
});
