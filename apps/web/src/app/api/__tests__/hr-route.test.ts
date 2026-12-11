import { describe, it, expect, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({
  createServerSupabaseClient: vi.fn(async () => ({
    auth: { getUser: vi.fn().mockResolvedValue({ data: { user: { id: "test-user" } } }) },
  })),
}));

import { NextRequest } from "next/server";
import { POST } from "../agent/hr/route";
import { validateQuestionText } from "../../../lib/hr-question-validation";

vi.mock("@/lib/rate-limit", () => ({
  checkRateLimit: vi.fn().mockResolvedValue({ limited: false, retryAfter: 0 }),
  resolveRateLimitKey: vi.fn().mockReturnValue("test-rate-key"),
  getClientIp: vi.fn().mockReturnValue("127.0.0.1"),
}));

vi.mock("@/lib/company-context-helper", () => {
  const mockMerge = vi.fn().mockResolvedValue(undefined);
  const mockGet = vi.fn().mockResolvedValue({ workspaceId: "1", startupId: "2" });
  return {
    getCompanyContextService: () => ({
      merge: mockMerge,
      get: mockGet,
    }),
  };
});

describe("HR Agent API Route (/api/agent/hr)", () => {
  const workspaceId = "11111111-1111-4111-8111-111111111111";
  const startupId = "22222222-2222-4222-8222-222222222222";

  it("validates interview questions rejecting leading and hypothetical-only questions", () => {
    // English leading
    const leadingEn = validateQuestionText("Don't you think teamwork is essential?", "english");
    expect(leadingEn.status).toBe("rejected");
    expect(leadingEn.rejectionReason).toContain("leading_question");
    expect(leadingEn.rewriteSuggestion).toBeDefined();

    // Arabic leading
    const leadingAr = validateQuestionText("أليس صحيح أنك تفضل العمل الجماعي؟", "arabic");
    expect(leadingAr.status).toBe("rejected");
    expect(leadingAr.rejectionReason).toContain("leading_question");

    // Hypothetical only
    const hypEn = validateQuestionText("Would you ever quit a job without notice?", "english");
    expect(hypEn.status).toBe("rejected");
    expect(hypEn.rejectionReason).toContain("hypothetical_only");

    // Approved behavioral question
    const goodQ = validateQuestionText(
      "Tell me about a specific time when you resolved a technical conflict with a peer.",
      "english"
    );
    expect(goodQ.status).toBe("approved");
    expect(goodQ.rejectionReason).toBeUndefined();
  });

  it("writes structured job description and updates company context", async () => {
    const req = new NextRequest("http://localhost/api/agent/hr", {
      method: "POST",
      body: JSON.stringify({
        action: "write_job_description",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          role_title: "Senior Fullstack Engineer",
          department: "Engineering",
          must_have_skills: ["TypeScript", "Next.js", "PostgreSQL"],
          startup_stage: "prototype",
          language: "english",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.title).toBe("Senior Fullstack Engineer");
    expect(json.data.stageAlignmentNotes).toContain("prototype");
    expect(json.data.mustHaveRequirements).toContain("TypeScript");
  });

  it("builds question bank with STAR probe follow-ups", async () => {
    const req = new NextRequest("http://localhost/api/agent/hr", {
      method: "POST",
      body: JSON.stringify({
        action: "build_question_bank",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          role_id: crypto.randomUUID(),
          interview_stage: "technical",
          evaluation_dimensions: [
            {
              dimension: "System Architecture",
              weight: 0.5,
              passCriteria: "Can design distributed fault-tolerant systems",
            },
            {
              dimension: "Database Optimization",
              weight: 0.5,
              passCriteria: "Can profile queries and select indexing strategies",
            },
          ],
          questions_per_dimension: 1,
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.questions).toHaveLength(2);
    expect(json.data.coverageReport[0].dimension).toBe("System Architecture");
  });

  it("scores candidate response against rubric pass criteria", async () => {
    const req = new NextRequest("http://localhost/api/agent/hr", {
      method: "POST",
      body: JSON.stringify({
        action: "score_response",
        payload: {
          workspace_id: workspaceId,
          startup_id: startupId,
          candidate_id: crypto.randomUUID(),
          role_id: crypto.randomUUID(),
          interview_stage: "technical",
          question: "Tell me about how you handled high throughput database queries.",
          candidate_response:
            "At my previous company, my role was to fix a Postgres bottleneck under 50k rpm. I implemented a process to analyze slow queries with pg_stat_statements, added composite B-tree indexes, and introduced a Redis caching tier. As a result, query p95 latency dropped by 85%.",
          evaluation_dimension: "Database Optimization",
          rubric_pass_criteria: "Understands profiling, indexing, and caching tradeoffs",
        },
      }),
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.ok).toBe(true);
    expect(json.data.score).toBe(100);
    expect(json.data.rubricPassCriteriaMet).toBe(true);
  });

  it("accepts simplified UI payloads for jd, questions, and offer tabs", async () => {
    for (const task_type of ["jd", "questions", "offer"] as const) {
      const req = new NextRequest("http://localhost/api/agent/hr", {
        method: "POST",
        body: JSON.stringify({
          role: "A",
          department: "",
          seniority: "Senior",
          task_type,
        }),
      });
      const res = await POST(req);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.ok).toBe(true);
    }
  });
});
