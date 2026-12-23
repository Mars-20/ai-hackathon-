import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { NextRequest } from "next/server";
import { POST } from "../agent/route";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false, retryAfter: 0 }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
  RATE_MAX: 10,
  RATE_WINDOW_MS: 60000,
}));

vi.mock("@/lib/cost", () => ({
  checkBudget: vi.fn().mockResolvedValue({ allowed: true }),
  extractUsageCost: vi.fn().mockReturnValue(0.001),
  recordSpendAsync: vi.fn().mockResolvedValue(undefined),
  COST_TABLE: { gemini_call: 0.004, groq_call: 0.001 },
}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn().mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { id: "user-123", email: "test@example.com" } },
      }),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn().mockResolvedValue({
              data: { workspace_id: "11111111-1111-1111-1111-111111111111" },
              error: null,
            }),
          })),
        })),
      })),
    })),
  }),
  createServiceRoleClient: vi.fn().mockReturnValue({
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          maybeSingle: vi.fn().mockResolvedValue({
            data: { status: "subscribed", plan: "pro" },
            error: null,
          }),
        }),
      }),
      insert: vi.fn().mockReturnValue({
        single: vi.fn().mockResolvedValue({ data: null, error: null }),
      }),
    }),
  }),
}));

vi.mock("@/lib/companion/hook", () => ({
  schedulePostSessionHook: vi.fn(() => ({ outcome: { done: false } })),
}));

vi.mock("@/lib/companion/dal", () => ({
  getCompiledContext: vi.fn().mockResolvedValue(""),
  getCompanionProfile: vi.fn().mockResolvedValue(null),
}));

const mockDispatch = vi.fn();
vi.mock("@/lib/hermas/supervisor", () => ({
  getHermasSupervisor: vi.fn(() => ({
    available: true,
    dispatch: mockDispatch,
  })),
}));

describe("HERMAS Supervisor route seam (/api/agent)", () => {
  it("dispatches through HERMAS when dispatch_mode is hermas and HERMAS answers", async () => {
    mockDispatch.mockResolvedValueOnce({
      answered: true,
      response: {
        content: "Hermas unified reply",
        packUsed: ["validation-copilot"],
        autonomyLevel: "L1",
        traceEventId: "trace-123",
      },
    });

    const req = new NextRequest("http://localhost/api/agent", {
      method: "POST",
      body: JSON.stringify({
        dispatch_mode: "hermas",
        idea: "A new AI startup idea",
        workspace_id: "11111111-1111-1111-1111-111111111111",
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.content).toBe("Hermas unified reply");
    expect(json.packUsed).toEqual(["validation-copilot"]);
    expect(mockDispatch).toHaveBeenCalledWith(
      expect.objectContaining({
        content: "A new AI startup idea",
        workspaceId: "11111111-1111-1111-1111-111111111111",
      })
    );
    const { schedulePostSessionHook } = await import("@/lib/companion/hook");
    expect(vi.mocked(schedulePostSessionHook)).toHaveBeenCalled();
    const scheduled = vi.mocked(schedulePostSessionHook).mock.results[0]?.value;
    expect(scheduled?.outcome.done).toBe(true);
  });
});
