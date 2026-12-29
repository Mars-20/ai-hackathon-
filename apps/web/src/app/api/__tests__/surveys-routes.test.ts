import { describe, test, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(),
  createServiceRoleClient: vi.fn(),
}));

import {
  createServerSupabaseClient,
  createServiceRoleClient,
} from "@/lib/supabase/server";

import { POST as createSurveyPOST } from "@/app/api/surveys/create/route";
import { GET as getSurveyGET } from "@/app/api/surveys/[token]/route";
import { POST as respondSurveyPOST } from "@/app/api/surveys/[token]/respond/route";
import { GET as liveSurveyGET } from "@/app/api/surveys/live/route";

const mockedClient = vi.mocked(createServerSupabaseClient);
const mockedService = vi.mocked(createServiceRoleClient);
type ServerClientMock = Awaited<ReturnType<typeof createServerSupabaseClient>>;
type ServiceClientMock = ReturnType<typeof createServiceRoleClient>;

describe("Surveys API Routes & Evidence Integration", () => {
  const startupId = "11111111-1111-1111-1111-111111111111";
  const surveyId = "22222222-2222-2222-2222-222222222222";
  const testToken = "testToken12";

  beforeEach(() => {
    vi.clearAllMocks();
  });

  test("respond endpoint explains invalid answers in the selected language", async () => {
    const req = new NextRequest(`http://localhost/api/surveys/${testToken}/respond`, {
      method: "POST",
      body: JSON.stringify({ answers: [], locale: "ar" }),
    });
    const res = await respondSurveyPOST(req, { params: Promise.resolve({ token: testToken }) });
    expect(res.status).toBe(400);
    expect((await res.json()).error).toMatch(/إجابة/);
  });

  test("create survey validates required fields", async () => {
    const req = new NextRequest("http://localhost/api/surveys/create", {
      method: "POST",
      body: JSON.stringify({ startup_id: "", title: "", questions: [] }),
    });

    const res = await createSurveyPOST(req);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("required");
  });

  test("create survey returns 401 when unauthenticated", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    } as unknown as ServerClientMock);
    mockedService.mockReturnValue({ from: vi.fn() } as unknown as ServiceClientMock);

    const req = new NextRequest("http://localhost/api/surveys/create", {
      method: "POST",
      body: JSON.stringify({
        startup_id: startupId,
        title: "T",
        questions: [{ text: "Q?" }],
      }),
    });

    const res = await createSurveyPOST(req);
    expect(res.status).toBe(401);
  });

  test("create survey forbids non-owner non-member", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "intruder" } } }) },
    } as unknown as ServerClientMock);
    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "startups") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: startupId, owner_id: "owner_1", workspace_id: "ws_1", name: "S" },
              error: null,
            }),
          };
        }
        if (table === "workspace_members") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest("http://localhost/api/surveys/create", {
      method: "POST",
      body: JSON.stringify({
        startup_id: startupId,
        title: "T",
        questions: [{ text: "Q?" }],
      }),
    });

    const res = await createSurveyPOST(req);
    expect(res.status).toBe(403);
  });

  test("create survey successfully stores survey and returns share links", async () => {
    mockedClient.mockResolvedValue({
      auth: {
        getUser: vi.fn().mockResolvedValue({ data: { user: { id: "user_1" } } }),
      },
    } as unknown as ServerClientMock);

    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "startups") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: startupId, workspace_id: "ws_1", owner_id: "user_1", name: "Test Startup" },
              error: null,
            }),
          };
        }
        if (table === "surveys") {
          return {
            insert: vi.fn().mockReturnThis(),
            select: vi.fn().mockReturnThis(),
            single: vi.fn().mockResolvedValue({
              data: {
                id: surveyId,
                startup_id: startupId,
                token: testToken,
                title: "Validation Survey",
                status: "active",
              },
              error: null,
            }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest("http://localhost/api/surveys/create", {
      method: "POST",
      body: JSON.stringify({
        startup_id: startupId,
        title: "Validation Survey",
        questions: [{ text: "How do you solve this currently?" }],
      }),
    });

    const res = await createSurveyPOST(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.token).toBeDefined();
    expect(body.share_links).toBeDefined();
    expect(body.share_links.whatsappUrl).toContain("https://wa.me/?text=");
    expect(body.share_links.telegramUrl).toContain("https://t.me/share/url?url=");
  });

  test("get survey returns active survey public data", async () => {
    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "surveys") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: surveyId,
                token: testToken,
                title: "Test Survey",
                questions: [{ id: "q1", text: "Q1" }],
                status: "active",
                startup_id: startupId,
              },
              error: null,
            }),
          };
        }
        if (table === "startups") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { name: "Test Startup", domain: "FinTech" },
              error: null,
            }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/surveys/${testToken}`);
    const res = await getSurveyGET(req, { params: Promise.resolve({ token: testToken }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.survey.title).toBe("Test Survey");
    expect(body.survey.startup_name).toBe("Test Startup");
  });

  test("respond rejects malformed answers with 400 (no crash)", async () => {
    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "surveys") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: surveyId, startup_id: startupId, workspace_id: "ws_1", title: "T", status: "active" },
              error: null,
            }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const bad1 = new NextRequest(`http://localhost/api/surveys/${testToken}/respond`, {
      method: "POST",
      body: JSON.stringify({ answers: [{ question_id: "q1" }, "hi"] }),
    });
    const res1 = await respondSurveyPOST(bad1, { params: Promise.resolve({ token: testToken }) });
    expect(res1.status).toBe(400);

    const bad2 = new NextRequest(`http://localhost/api/surveys/${testToken}/respond`, {
      method: "POST",
      body: JSON.stringify({ answers: [{ question_id: "q1", answer_text: "x".repeat(5000) }] }),
    });
    const res2 = await respondSurveyPOST(bad2, { params: Promise.resolve({ token: testToken }) });
    expect(res2.status).toBe(400);
  });

  test("respond survey records response (trigger owns evidence, single-writer)", async () => {
    let evidenceInserted = false;
    let responseInserted = false;

    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "surveys") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: surveyId,
                startup_id: startupId,
                workspace_id: "ws_1",
                title: "Test Survey",
                status: "active",
              },
              error: null,
            }),
            update: vi.fn().mockReturnThis(),
          };
        }
        if (table === "survey_responses") {
          return {
            insert: vi.fn().mockImplementation(() => {
              responseInserted = true;
              return {
                select: vi.fn().mockReturnThis(),
                single: vi.fn().mockResolvedValue({
                  data: { id: "resp_1" },
                  error: null,
                }),
              };
            }),
          };
        }
        if (table === "evidence") {
          return {
            insert: vi.fn().mockImplementation(() => {
              evidenceInserted = true;
              return Promise.resolve({ error: null });
            }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/surveys/${testToken}/respond`, {
      method: "POST",
      body: JSON.stringify({
        answers: [{ question_id: "q1", question_text: "Q1", answer_text: "I spent $50 last week on this" }],
        respondent_contact: "customer@example.com",
        time_spent_seconds: 50,
      }),
    });

    const res = await respondSurveyPOST(req, { params: Promise.resolve({ token: testToken }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.computed_rung).toBe(4);
    expect(responseInserted).toBe(true);
    // Single-writer: route must NOT insert evidence; DB trigger owns it in prod.
    expect(evidenceInserted).toBe(false);
  });

  test("live returns 401 when unauthenticated and never leaks PII", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: null } }) },
    } as unknown as ServerClientMock);
    const req = new NextRequest(`http://localhost/api/surveys/live?startup_id=${startupId}`);
    const res = await liveSurveyGET(req);
    expect(res.status).toBe(401);
  });

  test("live survey endpoint returns survey summary and responses breakdown", async () => {
    mockedClient.mockResolvedValue({
      auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "owner_1" } } }) },
    } as unknown as ServerClientMock);
    const fakeAdmin = {
      from: vi.fn((table: string) => {
        if (table === "startups") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: { id: startupId, owner_id: "owner_1", workspace_id: null },
              error: null,
            }),
          };
        }
        if (table === "surveys") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            limit: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({
              data: {
                id: surveyId,
                token: testToken,
                title: "Live Survey",
                questions: [{ id: "q1", text: "What happened?" }],
                status: "active",
                response_count: 5,
              },
              error: null,
            }),
          };
        }
        if (table === "survey_responses") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            order: vi.fn().mockReturnThis(),
            limit: vi.fn().mockResolvedValue({
              data: [
                { id: "r1", computed_rung: 4, created_at: new Date().toISOString(), answers: [{ question_id: "q1", answer_text: "Contact person@example.com" }] },
                { id: "r2", computed_rung: 4, created_at: new Date().toISOString() },
                { id: "r3", computed_rung: 2, created_at: new Date().toISOString() },
              ],
              error: null,
            }),
          };
        }
        if (table === "workspace_members") {
          return {
            select: vi.fn().mockReturnThis(),
            eq: vi.fn().mockReturnThis(),
            maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
          };
        }
        return {};
      }),
    };
    mockedService.mockReturnValue(fakeAdmin as unknown as ServiceClientMock);

    const req = new NextRequest(`http://localhost/api/surveys/live?startup_id=${startupId}`);
    const res = await liveSurveyGET(req);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.has_survey).toBe(true);
    expect(body.total_responses).toBe(5);
    expect(body.breakdown[4]).toBe(2);
    expect(body.breakdown[2]).toBe(1);
    expect(body.analysis[0].answer_count).toBe(1);
    expect(body.analysis[0].examples[0]).toBe("Contact [redacted-email]");
    for (const r of body.recent) {
      expect(r.respondent_contact).toBeUndefined();
      expect(r.respondent_name).toBeUndefined();
      expect(r.answers).toBeUndefined();
    }
  });
});
