import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";

import {
  A2AProtocolHandler,
  a2aSigningPayload,
  computeA2ASignature,
  type A2APeer,
} from "@/lib/integration/a2a-handler";
import { MCPServer, type MCPToolDefinition } from "@/lib/integration/mcp-server";
import {
  MEMORY_LIST_DEFAULT_LIMIT,
  MEMORY_LIST_MAX_LIMIT,
  PUBLIC_API_SCOPE_ALL,
  PUBLIC_API_SCOPES,
  PublicApiService,
  hasPublicApiScope,
  type PublicApiStore,
} from "@/lib/integration/public-api";

/**
 * The security guarantees of the integration layer.
 *
 * The three modules under test are pure, so the guarantees are asserted
 * against the code itself and not against a database.
 */

const WEB_ROOT = resolve(process.cwd());
const TIMESTAMP = 1_700_000_000;

const PEER: A2APeer = {
  id: "peer-1",
  secret: "s3cr3t",
  agentCard: { name: "Peer", description: "A peer", version: "1", skills: [] },
  allowedWorkspaces: ["ws-1"],
  allowedActions: ["sessions:create"],
  isActive: true,
};

function a2aHandler(): A2AProtocolHandler {
  return new A2AProtocolHandler({
    peers: {
      findPeer: async (peerId: string) => (peerId === PEER.id ? PEER : null),
    },
    delegator: { delegate: async () => ({ ok: true }) },
    now: () => TIMESTAMP,
  });
}

describe("A2A signature covers the task input", () => {
  const task = {
    action: "sessions:create",
    description: "create a session",
    input: { title: "hello" },
  };

  it("accepts a request that was signed with its input", async () => {
    const signature = computeA2ASignature(
      PEER.secret,
      TIMESTAMP,
      task.action,
      task.description,
      task.input,
    );
    const result = await a2aHandler().handle(
      { peerId: PEER.id, task, timestamp: TIMESTAMP, signature },
      "ws-1",
    );
    expect(result.ok).toBe(true);
  });

  it("rejects a request whose input was swapped after signing", async () => {
    const signature = computeA2ASignature(
      PEER.secret,
      TIMESTAMP,
      task.action,
      task.description,
      task.input,
    );
    const result = await a2aHandler().handle(
      {
        peerId: PEER.id,
        task: { ...task, input: { title: "something else" } },
        timestamp: TIMESTAMP,
        signature,
      },
      "ws-1",
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
  });

  it("rejects a signature that leaves the input out", async () => {
    // The version 1 payload did not cover the input. A peer that still signs
    // it fails loudly instead of running an unsigned task.
    const signature = computeA2ASignature(
      PEER.secret,
      TIMESTAMP,
      task.action,
      task.description,
    );
    const result = await a2aHandler().handle(
      { peerId: PEER.id, task, timestamp: TIMESTAMP, signature },
      "ws-1",
    );
    expect(result.ok).toBe(false);
    expect(result.status).toBe(401);
  });

  it("signs the same bytes whatever the key order of the input is", () => {
    expect(a2aSigningPayload(1, "act", "desc", { b: 1, a: 2 })).toBe(
      a2aSigningPayload(1, "act", "desc", { a: 2, b: 1 }),
    );
  });
});

describe("MCP authorization denies by default", () => {
  const tool: MCPToolDefinition = {
    name: "search",
    description: "search",
    inputSchema: {},
    requiredAction: "sessions:create",
    handler: async () => ({ ok: true }),
  };

  it("denies every call when no permission checker is configured", async () => {
    const server = new MCPServer({ tools: [tool] });
    const result = await server.callTool(
      "search",
      {},
      { workspaceId: "ws-1", userId: "user-1" },
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Permission denied");
  });

  it("denies a call whose action is not in the scope list", async () => {
    const server = new MCPServer({
      tools: [tool],
      permissions: { can: async () => true },
    });
    const result = await server.callTool(
      "search",
      {},
      { workspaceId: "ws-1", userId: "user-1", scopes: ["memory:read"] },
    );
    expect(result.isError).toBe(true);
  });

  it("allows a call whose action is in the scope list", async () => {
    const server = new MCPServer({
      tools: [tool],
      permissions: { can: async () => true },
    });
    const result = await server.callTool(
      "search",
      {},
      { workspaceId: "ws-1", userId: "user-1", scopes: ["sessions:create"] },
    );
    expect(result.isError).toBe(false);
  });

  it("does not leak the reason of a failed tool", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const server = new MCPServer({
      tools: [
        {
          ...tool,
          handler: async () => {
            throw new Error("row 42 of table leads");
          },
        },
      ],
      permissions: { can: async () => true },
    });
    const result = await server.callTool(
      "search",
      {},
      { workspaceId: "ws-1", userId: "user-1" },
    );
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toBe("Tool execution failed");
    expect(result.content[0].text).not.toContain("leads");
    logged.mockRestore();
  });
});

describe("public API scopes", () => {
  it("denies a credential that carries no scope", () => {
    expect(hasPublicApiScope([], PUBLIC_API_SCOPES.sessionsCreate)).toBe(false);
    expect(hasPublicApiScope(null, PUBLIC_API_SCOPES.sessionsCreate)).toBe(false);
    expect(hasPublicApiScope(undefined, PUBLIC_API_SCOPES.sessionsCreate)).toBe(false);
  });

  it("grants everything with the wildcard", () => {
    expect(
      hasPublicApiScope([PUBLIC_API_SCOPE_ALL], PUBLIC_API_SCOPES.memoryWrite),
    ).toBe(true);
  });

  it("grants only the carried scope", () => {
    expect(hasPublicApiScope(["memory:read"], PUBLIC_API_SCOPES.memoryRead)).toBe(
      true,
    );
    expect(hasPublicApiScope(["memory:read"], PUBLIC_API_SCOPES.memoryWrite)).toBe(
      false,
    );
  });
});

describe("the public API clamps the memory list limit", () => {
  function storeWithLimit(): { store: PublicApiStore; limits: number[] } {
    const limits: number[] = [];
    const store = {
      insertTask: async () => {
        throw new Error("not used");
      },
      getTask: async () => null,
      listWorkspacePacks: async () => [],
      setWorkspacePackEnabled: async () => {},
      listMemory: async (_workspaceId: string, limit: number) => {
        limits.push(limit);
        return [];
      },
      insertMemory: async () => ({
        id: "m-1",
        content: "",
        type: "context",
        tags: [],
        createdAt: new Date(0),
      }),
    } satisfies PublicApiStore;
    return { store, limits };
  }

  it("falls back to the default limit", async () => {
    const { store, limits } = storeWithLimit();
    const service = new PublicApiService({ store });
    await service.manageMemory("ws-1", { kind: "list" });
    expect(limits[0]).toBe(MEMORY_LIST_DEFAULT_LIMIT);
  });

  it("caps the limit at the maximum", async () => {
    const { store, limits } = storeWithLimit();
    const service = new PublicApiService({ store });
    await service.manageMemory("ws-1", { kind: "list", limit: 10_000 });
    expect(limits[0]).toBe(MEMORY_LIST_MAX_LIMIT);
  });

  it("never asks for fewer than one row", async () => {
    const { store, limits } = storeWithLimit();
    const service = new PublicApiService({ store });
    await service.manageMemory("ws-1", { kind: "list", limit: 0 });
    expect(limits[0]).toBe(1);
  });
});

describe("every public route demands a scope", () => {
  const routes = ["sessions", "packs", "memory", join("tasks", "[taskId]")];

  it("passes the required scope to the handler", () => {
    for (const route of routes) {
      const source = readFileSync(
        join(WEB_ROOT, "src", "app", "api", "public", route, "route.ts"),
        "utf8",
      );
      expect(source).toMatch(/handlePublicApiRequest\(request, PUBLIC_API_SCOPES\./);
    }
  });
});
