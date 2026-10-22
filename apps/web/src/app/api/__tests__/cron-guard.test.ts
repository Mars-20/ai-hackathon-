// The compliance and memory cron jobs.
//
// Every one of them destroys data that a user was promised would be deleted.
// They therefore fail closed: a missing or wrong `CRON_SECRET` is rejected
// before any work is done, and a failure never leaks its reason to the caller.

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServiceRoleClient: vi.fn(),
  createServerSupabaseClient: vi.fn(),
}));

vi.mock("@/lib/compliance/compliance-server", () => ({
  createRetentionStore: vi.fn(),
  createErasureStore: vi.fn(),
  createErasureConfirmationSender: vi.fn(),
}));

vi.mock("@/lib/compliance/retention", () => ({
  buildRetentionPlan: vi.fn(),
}));

vi.mock("@/lib/compliance/erasure", () => ({
  buildErasureConfirmation: vi.fn(),
  withinErasureWindow: vi.fn(() => true),
}));

vi.mock("@/lib/compliance/tenant-tables", () => ({
  erasureManagedTables: vi.fn(() => []),
}));

vi.mock("@/lib/workspace/audit-writer", () => ({
  AUDIT_ACTION_TYPES: { RETENTION_PURGE: "retention.purge" },
}));

vi.mock("@/lib/continuity/continuity-server", () => ({
  createSupabaseMemoryStore: vi.fn(),
}));

vi.mock("@/lib/continuity/continuity-layer", () => ({
  HARD_DELETE_GRACE_MS: 86_400_000,
  hardDeleteExpiredEmbeddings: vi.fn(),
}));

import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  createErasureStore,
  createRetentionStore,
} from "@/lib/compliance/compliance-server";
import { hardDeleteExpiredEmbeddings } from "@/lib/continuity/continuity-layer";

import { GET as dataRetentionGET } from "@/app/api/cron/data-retention-cleanup/route";
import { GET as erasureCompletionGET } from "@/app/api/cron/erasure-completion/route";
import { GET as hardDeleteEmbeddingsGET } from "@/app/api/cron/hard-delete-embeddings/route";

const CRON_SECRET = "test-cron-secret";

const mockedService = vi.mocked(createServiceRoleClient);
const mockedRetentionStore = vi.mocked(createRetentionStore);
const mockedErasureStore = vi.mocked(createErasureStore);
const mockedHardDelete = vi.mocked(hardDeleteExpiredEmbeddings);

function cronRequest(path: string, secret: string | null = CRON_SECRET): NextRequest {
  const headers: Record<string, string> = {};
  if (secret !== null) headers.authorization = `Bearer ${secret}`;
  return new NextRequest(`http://localhost${path}`, { headers });
}

const ROUTES = [
  { name: "data-retention-cleanup", path: "/api/cron/data-retention-cleanup", run: dataRetentionGET },
  { name: "erasure-completion", path: "/api/cron/erasure-completion", run: erasureCompletionGET },
  { name: "hard-delete-embeddings", path: "/api/cron/hard-delete-embeddings", run: hardDeleteEmbeddingsGET },
];

describe("the compliance cron jobs fail closed", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = CRON_SECRET;
    mockedService.mockReturnValue({} as never);
    mockedRetentionStore.mockReturnValue({
      listTenantsToPurge: vi.fn(async () => []),
      purgeTenant: vi.fn(async () => 0),
    } as never);
    mockedErasureStore.mockReturnValue({
      findDue: vi.fn(async () => []),
    } as never);
    mockedHardDelete.mockResolvedValue(0);
  });

  for (const route of ROUTES) {
    it(`${route.name} rejects a request without the cron secret`, async () => {
      const res = await route.run(cronRequest(route.path, "wrong"));
      expect(res.status).toBe(401);
      await expect(res.json()).resolves.toEqual({ error: "Unauthorized" });
    });

    it(`${route.name} rejects a request when no secret is configured`, async () => {
      delete process.env.CRON_SECRET;
      const res = await route.run(cronRequest(route.path, null));
      expect(res.status).toBe(401);
    });

    it(`${route.name} does not do any work when the request is rejected`, async () => {
      await route.run(cronRequest(route.path, "wrong"));
      expect(mockedHardDelete).not.toHaveBeenCalled();
      expect(mockedRetentionStore.mock.results).toHaveLength(0);
      expect(mockedErasureStore.mock.results).toHaveLength(0);
    });
  }
});

describe("the compliance cron jobs do not leak the reason of a failure", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = CRON_SECRET;
    mockedService.mockReturnValue({} as never);
  });

  it("keeps the hard delete failure out of the response", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedHardDelete.mockRejectedValue(new Error("row 42 of table leads"));
    const res = await hardDeleteEmbeddingsGET(
      cronRequest("/api/cron/hard-delete-embeddings"),
    );
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Internal error" });
    logged.mockRestore();
  });

  it("keeps the erasure failure out of the response", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedErasureStore.mockReturnValue({
      findDue: vi.fn(async () => {
        throw new Error("erasure row 7 could not be read");
      }),
    } as never);
    const res = await erasureCompletionGET(
      cronRequest("/api/cron/erasure-completion"),
    );
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Internal error" });
    logged.mockRestore();
  });
});
