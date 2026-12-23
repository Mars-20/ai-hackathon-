import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { POST } from "../workspace/[id]/or/route";
import requestFixture from "@ai-os/or-contracts/fixtures/solve-request.valid.json";

const auth = vi.hoisted(() => vi.fn());
const member = vi.hoisted(() => vi.fn());
const rpc = vi.hoisted(() => vi.fn());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: async () => ({
    auth: { getUser: auth },
    from: member,
  }),
  createServiceRoleClient: () => ({ rpc }),
}));
const id = randomUUID(),
  actor = randomUUID();
function request(body: unknown) {
  return POST(
    new Request("https://app.invalid/api/workspace/" + id + "/or", {
      method: "POST",
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}
beforeEach(() => {
  vi.unstubAllEnvs();
  vi.stubEnv("OR_LP_ENABLED", "true");
  vi.stubEnv("OR_MIP_ENABLED", "true");
  vi.stubEnv("OR_WSM_ENABLED", "true");
  vi.resetAllMocks();
});
afterEach(() => {
  vi.unstubAllEnvs();
});
it("does not access privileged storage for an anonymous request", async () => {
  auth.mockResolvedValue({ data: { user: null }, error: null });
  const response = await request({ action: "draft" });
  expect(response.status).toBe(401);
  expect(member).not.toHaveBeenCalled();
  expect(rpc).not.toHaveBeenCalled();
});
it("scopes membership to the session actor and URL, then calls the service-only RPC", async () => {
  auth.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  const query = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { role: "member" } }),
  };
  member.mockReturnValue(query);
  rpc.mockResolvedValue({
    data: { status: "blocked", reason: "PRIVACY_POLICY_PENDING" },
    error: null,
  });
  const response = await request({ action: "draft" });
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: "PRIVACY_POLICY_PENDING" });
  expect(query.eq.mock.calls).toEqual([
    ["workspace_id", id],
    ["user_id", actor],
  ]);
  expect(rpc).toHaveBeenCalledWith("or_sync_command", {
    p_action: "draft",
    p_workspace_id: id,
    p_actor_id: actor,
    p_data: { action: "draft" },
  });
  expect(response.headers.get("cache-control")).toContain("no-store");
});
it("blocks completing a disabled solver family before privileged storage", async () => {
  vi.stubEnv("OR_LP_ENABLED", "false");
  vi.stubEnv("OR_MIP_ENABLED", "true");
  vi.stubEnv("OR_WSM_ENABLED", "false");
  auth.mockResolvedValue({ data: { user: { id: actor } }, error: null });
  member.mockReturnValue({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { role: "member" } }),
  });

  const response = await request({
    action: "complete",
    draft_id: randomUUID(),
    version: 1,
    spec: requestFixture.problem_spec,
  });

  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "FEATURE_DISABLED" });
  expect(rpc).not.toHaveBeenCalled();
});
