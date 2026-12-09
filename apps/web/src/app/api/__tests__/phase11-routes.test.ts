// Phase 11 — Assistant Mode routes.
//
// The two cron jobs and the feedback endpoint of the Assistant Mode:
//   • GET  /api/cron/proactive-insights — the daily detection (Req 5.3, 5.4);
//   • GET  /api/cron/weekly-summary      — the weekly summary (Req 5.6);
//   • POST /api/assistant/feedback       — the rating of an answer (Req 6.1).

import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

// The supervisor opens service-role connections behind `import "server-only"`,
// which throws under vitest. The supervisor itself is replaced below, so the
// routes are tested against the contract they actually use.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

vi.mock("@/lib/assistant/insights-server", () => ({
  listWorkspacesForInsights: vi.fn(),
  detectAndReportInsights: vi.fn(),
  createWeeklySummary: vi.fn(),
}));

vi.mock("@/lib/hermas/supervisor", () => ({
  getHermasSupervisor: vi.fn(),
}));

vi.mock("@/lib/improvement/improvement-server", () => ({
  createServerSelfImprovementPipeline: vi.fn(),
  createImprovementRecorder: vi.fn(),
  createNegativeFeedbackRecorder: vi.fn(),
}));

vi.mock("@/lib/agent-workspace", () => ({
  resolveEffectiveWorkspaceId: vi.fn(),
}));

import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";
import {
  createWeeklySummary,
  detectAndReportInsights,
  listWorkspacesForInsights,
} from "@/lib/assistant/insights-server";
import { getHermasSupervisor } from "@/lib/hermas/supervisor";
import {
  createImprovementRecorder,
  createNegativeFeedbackRecorder,
  createServerSelfImprovementPipeline,
} from "@/lib/improvement/improvement-server";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";

import { GET as proactiveInsightsGET } from "@/app/api/cron/proactive-insights/route";
import { GET as weeklySummaryGET } from "@/app/api/cron/weekly-summary/route";
import { POST as assistantFeedbackPOST } from "@/app/api/assistant/feedback/route";

const mockedService = vi.mocked(createServiceRoleClient);
const mockedUserClient = vi.mocked(createServerSupabaseClient);
const mockedListWorkspaces = vi.mocked(listWorkspacesForInsights);
const mockedDetect = vi.mocked(detectAndReportInsights);
const mockedCreateSummary = vi.mocked(createWeeklySummary);
const mockedGetSupervisor = vi.mocked(getHermasSupervisor);
const mockedPipeline = vi.mocked(createServerSelfImprovementPipeline);
const mockedRecorder = vi.mocked(createImprovementRecorder);
const mockedNegativeRecorder = vi.mocked(createNegativeFeedbackRecorder);
const mockedWorkspace = vi.mocked(resolveEffectiveWorkspaceId);

const CRON_SECRET = "test-cron-secret";

/**
 * The supervisor the cron routes announce their events through.
 *
 * The supervisor owns the choice between HERMAS and the platform's own
 * Integration Harness — the routes only ask it to publish an event.
 */
function supervisorStub(publishEvent: ReturnType<typeof vi.fn>) {
  return {
    available: false,
    state: () => "disabled" as const,
    loadSessionContext: vi.fn(),
    recordOutcome: vi.fn(),
    publishEvent,
  };
}

function cronRequest(path: string, secret: string | null = CRON_SECRET): NextRequest {
  const headers: Record<string, string> = {};
  if (secret !== null) headers.authorization = `Bearer ${secret}`;
  return new NextRequest(`http://localhost${path}`, { headers });
}

function feedbackRequest(body: unknown): NextRequest {
  return new NextRequest("http://localhost/api/assistant/feedback", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("cron — proactive insights", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = CRON_SECRET;
    mockedService.mockReturnValue({} as never);
    mockedGetSupervisor.mockReturnValue(
      supervisorStub(vi.fn().mockResolvedValue(undefined)) as never
    );
    mockedListWorkspaces.mockResolvedValue([]);
  });

  it("rejects a request without the cron secret", async () => {
    const res = await proactiveInsightsGET(cronRequest("/api/cron/proactive-insights", "wrong"));
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toEqual({ error: "Unauthorized" });
  });

  it("rejects a request when no secret is configured", async () => {
    delete process.env.CRON_SECRET;
    const res = await proactiveInsightsGET(cronRequest("/api/cron/proactive-insights", null));
    expect(res.status).toBe(401);
  });

  it("scans every workspace and reports the result", async () => {
    mockedListWorkspaces.mockResolvedValue(["ws-1", "ws-2"]);
    mockedDetect.mockResolvedValue({ detected: 1, reported: 1 });

    const res = await proactiveInsightsGET(cronRequest("/api/cron/proactive-insights"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.workspaces).toBe(2);
    expect(body.detected).toBe(2);
    expect(body.reported).toBe(2);
  });

  it("announces a reported insight to the subscribers", async () => {
    const publishEvent = vi.fn().mockResolvedValue(undefined);
    mockedGetSupervisor.mockReturnValue(supervisorStub(publishEvent) as never);
    mockedListWorkspaces.mockResolvedValue(["ws-1"]);
    mockedDetect.mockResolvedValue({ detected: 1, reported: 1 });

    await proactiveInsightsGET(cronRequest("/api/cron/proactive-insights"));

    expect(publishEvent).toHaveBeenCalledTimes(1);
    expect(publishEvent.mock.calls[0][0]).toMatchObject({
      eventType: "health:alert",
      workspaceId: "ws-1",
    });
  });

  it("stays silent when nothing was reported", async () => {
    const publishEvent = vi.fn().mockResolvedValue(undefined);
    mockedGetSupervisor.mockReturnValue(supervisorStub(publishEvent) as never);
    mockedListWorkspaces.mockResolvedValue(["ws-1"]);
    mockedDetect.mockResolvedValue({ detected: 1, reported: 0 });

    await proactiveInsightsGET(cronRequest("/api/cron/proactive-insights"));

    expect(publishEvent).not.toHaveBeenCalled();
  });

  it("does not leak the reason of the failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedListWorkspaces.mockRejectedValue(new Error("database is down"));
    const res = await proactiveInsightsGET(cronRequest("/api/cron/proactive-insights"));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Internal error" });
    // The reason is kept in the log, never in the response.
    expect(JSON.stringify(logged.mock.calls)).toContain("database is down");
    logged.mockRestore();
  });
});

describe("cron — weekly summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = CRON_SECRET;
    mockedService.mockReturnValue({} as never);
    mockedGetSupervisor.mockReturnValue(
      supervisorStub(vi.fn().mockResolvedValue(undefined)) as never
    );
    mockedListWorkspaces.mockResolvedValue([]);
  });

  it("rejects a request without the cron secret", async () => {
    const res = await weeklySummaryGET(cronRequest("/api/cron/weekly-summary", "wrong"));
    expect(res.status).toBe(401);
  });

  it("builds the summary of every workspace", async () => {
    mockedListWorkspaces.mockResolvedValue(["ws-1"]);
    mockedCreateSummary.mockResolvedValue({
      workspaceId: "ws-1",
      rangeStart: "2026-03-11T00:00:00.000Z",
      rangeEnd: "2026-03-18T00:00:00.000Z",
      accomplished: [
        { labelKey: "summary.assumptionValidated", subjectId: "a-1", facts: {} },
      ],
      pending: [
        { labelKey: "summary.assumptionOpen", subjectId: "a-2", facts: {} },
        { labelKey: "summary.experimentOpen", subjectId: "e-1", facts: {} },
      ],
      recommendation: {
        labelKey: "summary.recommendRevise",
        subjectId: "a-1",
        facts: {},
      },
      prose: "prose",
    });

    const res = await weeklySummaryGET(cronRequest("/api/cron/weekly-summary"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);
    expect(body.summaries).toHaveLength(1);
    expect(body.summaries[0]).toMatchObject({
      workspaceId: "ws-1",
      accomplished: 1,
      pending: 2,
    });
  });

  it("announces the summary to the subscribers", async () => {
    const publishEvent = vi.fn().mockResolvedValue(undefined);
    mockedGetSupervisor.mockReturnValue(supervisorStub(publishEvent) as never);
    mockedListWorkspaces.mockResolvedValue(["ws-1"]);
    mockedCreateSummary.mockResolvedValue({
      workspaceId: "ws-1",
      rangeStart: "2026-03-11T00:00:00.000Z",
      rangeEnd: "2026-03-18T00:00:00.000Z",
      accomplished: [],
      pending: [],
      recommendation: {
        labelKey: "summary.recommendStartExperiment",
        subjectId: null,
        facts: {},
      },
      prose: "prose",
    });

    await weeklySummaryGET(cronRequest("/api/cron/weekly-summary"));

    expect(publishEvent.mock.calls[0][0]).toMatchObject({
      eventType: "weekly:summary:ready",
      workspaceId: "ws-1",
    });
  });

  it("does not leak the reason of the failure", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    mockedListWorkspaces.mockRejectedValue(new Error("database is down"));
    const res = await weeklySummaryGET(cronRequest("/api/cron/weekly-summary"));
    expect(res.status).toBe(500);
    await expect(res.json()).resolves.toEqual({ error: "Internal error" });
    // The reason is kept in the log, never in the response.
    expect(JSON.stringify(logged.mock.calls)).toContain("database is down");
    logged.mockRestore();
  });
});

describe("POST /api/assistant/feedback", () => {
  const user = { id: "user-1" };

  function mockUserClient(
    conversation: unknown,
    message: unknown = conversation
  ): void {
    const builder = (table: string): Record<string, unknown> => {
      const chain: Record<string, unknown> = {};
      for (const method of ["select", "eq", "limit"]) {
        chain[method] = () => chain;
      }
      chain.maybeSingle = vi.fn().mockResolvedValue({
        data: table === "assistant_messages" ? message : conversation,
        error: null,
      });
      return chain;
    };
    mockedUserClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user } }) },
      from: vi.fn((table: string) => builder(table)),
    } as never);
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockedService.mockReturnValue({} as never);
    mockedPipeline.mockReturnValue({} as never);
    mockedWorkspace.mockResolvedValue("ws-1");
    mockUserClient({ id: "session-1" });
  });

  it("rejects an unauthenticated request", async () => {
    mockedUserClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
      from: vi.fn(),
    } as never);

    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "negative" })
    );
    expect(res.status).toBe(401);
    await expect(res.json()).resolves.toMatchObject({
      code: "UNAUTHENTICATED",
    });
  });

  it("rejects an invalid payload", async () => {
    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "sideways" })
    );
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toMatchObject({
      code: "INVALID_FEEDBACK",
    });
  });

  it("rejects the rating of a session the caller does not own", async () => {
    mockUserClient(null);

    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "negative" })
    );
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      code: "UNKNOWN_SESSION",
    });
  });

  it("rejects the rating of a message that is not in the conversation", async () => {
    mockUserClient({ id: "session-1" }, null);

    const res = await assistantFeedbackPOST(
      feedbackRequest({
        sessionId: "session-1",
        messageId: "msg-9",
        rating: "negative",
      })
    );
    expect(res.status).toBe(404);
    await expect(res.json()).resolves.toMatchObject({
      code: "UNKNOWN_MESSAGE",
    });
  });

  it("records the rated message on the signal", async () => {
    mockUserClient({ id: "session-1" }, { id: "msg-1" });
    const record = vi.fn().mockResolvedValue({ id: "signal-1" });
    mockedNegativeRecorder.mockReturnValue(record as never);

    const res = await assistantFeedbackPOST(
      feedbackRequest({
        sessionId: "session-1",
        messageId: "msg-1",
        rating: "negative",
      })
    );
    expect(res.status).toBe(200);
    expect(record).toHaveBeenCalledWith(
      "session-1",
      expect.objectContaining({ messageId: "msg-1" })
    );
  });

  it("rejects the rating when the caller has no workspace", async () => {
    mockedWorkspace.mockResolvedValue(null);

    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "negative" })
    );
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toMatchObject({ code: "NO_WORKSPACE" });
  });

  it("records a negative rating as a failure signal", async () => {
    const record = vi.fn().mockResolvedValue({ id: "signal-1" });
    mockedNegativeRecorder.mockReturnValue(record as never);

    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "negative" })
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      recorded: "negative",
    });
    expect(record).toHaveBeenCalledWith("session-1", {
      workspaceId: "ws-1",
      packId: "validation-copilot",
      toolName: "assistant_chat",
      verifierAccepted: false,
      // No message was rated in this request, so the signal carries no message.
      messageId: null,
    });
  });

  it("records a positive rating as a success signal", async () => {
    const record = vi.fn().mockResolvedValue({ id: "signal-1" });
    mockedRecorder.mockReturnValue(record as never);

    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "positive" })
    );
    expect(res.status).toBe(200);
    expect(record).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "ws-1",
        sessionId: "session-1",
        outcome: "success",
        userRating: "positive",
        verifierAccepted: true,
      })
    );
  });

  it("keeps the pack and the tool of the caller when they are given", async () => {
    const record = vi.fn().mockResolvedValue({ id: "signal-1" });
    mockedNegativeRecorder.mockReturnValue(record as never);

    await assistantFeedbackPOST(
      feedbackRequest({
        sessionId: "session-1",
        rating: "negative",
        packId: "other-pack",
        toolName: "other_tool",
      })
    );
    expect(record).toHaveBeenCalledWith(
      "session-1",
      expect.objectContaining({ packId: "other-pack", toolName: "other_tool" })
    );
  });

  it("fails when the signal cannot be stored", async () => {
    mockedNegativeRecorder.mockReturnValue(
      vi.fn().mockRejectedValue(new Error("store is down")) as never
    );

    const res = await assistantFeedbackPOST(
      feedbackRequest({ sessionId: "session-1", rating: "negative" })
    );
    expect(res.status).toBe(503);
    await expect(res.json()).resolves.toMatchObject({
      code: "FEEDBACK_UNAVAILABLE",
    });
  });
});
