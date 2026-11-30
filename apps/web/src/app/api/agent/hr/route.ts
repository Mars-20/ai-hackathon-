import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import {
  clampText,
  detectLanguageFromText,
  persistContextIfScoped,
  resolveUiContextIds,
} from "@/lib/agent/ui-adapter";
import { sanitizeForPrompt } from "../../../../../../../packages/tools/tool-guard";
import { validateQuestionText } from "@/lib/hr-question-validation";
import {
  writeJobDescriptionArgs,
  buildQuestionBankArgs,
  validateInterviewQuestionArgs,
  scoreInterviewResponseArgs,
  synthesizeCandidateFeedbackArgs,
  draftOfferLetterArgs,
  type JobDescriptionResult,
  type QuestionBankResult,
  type InterviewScoreResult,
} from "../../../../../../../packages/tools/hr-interview";

const hrRequestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("write_job_description"),
    payload: writeJobDescriptionArgs,
  }),
  z.object({
    action: z.literal("build_question_bank"),
    payload: buildQuestionBankArgs,
  }),
  z.object({
    action: z.literal("validate_question"),
    payload: validateInterviewQuestionArgs,
  }),
  z.object({
    action: z.literal("score_response"),
    payload: scoreInterviewResponseArgs,
  }),
  z.object({
    action: z.literal("synthesize_feedback"),
    payload: synthesizeCandidateFeedbackArgs,
  }),
  z.object({
    action: z.literal("draft_offer_letter"),
    payload: draftOfferLetterArgs,
  }),
]);

// ── UI adapter: maps the simplified dashboard payload → full action/payload ──
function adaptHrUiPayload(rawBody: unknown): unknown {
  if (!rawBody || typeof rawBody !== "object" || Array.isArray(rawBody)) {
    return rawBody;
  }
  const raw = rawBody as Record<string, unknown>;
  if (raw.action) return raw; // already full format

  const task = String(raw.task_type || "jd");
  const { workspace_id, startup_id } = resolveUiContextIds(raw);
  const roleTitle = clampText(raw.role || raw.role_title, "Software Engineer", 2, 200);
  const rawDept = String(raw.department ?? "").trim();
  const department = rawDept.length >= 2 ? rawDept.slice(0, 100) : "Engineering";
  const seniority = String(raw.seniority || "Mid").trim() || "Mid";
  const language = detectLanguageFromText(raw.language, roleTitle);

  if (task === "jd") {
    return {
      action: "write_job_description",
      payload: {
        workspace_id,
        startup_id,
        role_title: roleTitle,
        department,
        startup_stage: "scaling",
        must_have_skills: [`${seniority}-level ${roleTitle}`.slice(0, 100)],
        nice_to_have_skills: [],
        language,
      },
    };
  }
  if (task === "questions") {
    return {
      action: "build_question_bank",
      payload: {
        workspace_id,
        startup_id,
        role_id: crypto.randomUUID(),
        interview_stage: "technical",
        evaluation_dimensions: [
          {
            dimension: "Technical Expertise",
            weight: 0.5,
            passCriteria: `Demonstrates core ${roleTitle} skills`.slice(0, 300),
          },
          {
            dimension: "Problem Solving",
            weight: 0.3,
            passCriteria: "Structures solutions clearly",
          },
          {
            dimension: "Communication",
            weight: 0.2,
            passCriteria: "Explains ideas concisely",
          },
        ],
        questions_per_dimension: 2,
      },
    };
  }
  if (task === "offer") {
    const candidateName = clampText(raw.candidate_name, "Candidate", 2, 120);
    const parsedSalary = Number(raw.base_salary_egp);
    const salary = Number.isFinite(parsedSalary) && parsedSalary > 0 ? parsedSalary : 15000;
    return {
      action: "draft_offer_letter",
      payload: {
        workspace_id,
        startup_id,
        candidate_id: crypto.randomUUID(),
        candidate_full_name: candidateName,
        role_id: crypto.randomUUID(),
        base_salary_egp: salary,
        start_date: new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0],
        language: language === "bilingual" ? "english" : language,
      },
    };
  }

  return raw;
}

export async function POST(req: NextRequest) {
  // 1. Rate limiting
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ ip, route: "/api/agent/hr" });
  const rateLimit = await checkRateLimit({ key: rateKey });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  // 2. Parse body
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Invalid JSON request body", { status: 400 });
  }

  // 2a. Adapt simple UI payload → full action/payload schema
  const adapted = adaptHrUiPayload(body);

  const parsed = hrRequestSchema.safeParse(adapted);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid HR agent request parameters", {
      status: 400,
      details: parsed.error.flatten(),
    });
  }

  const contextService = getCompanyContextService();

  switch (parsed.data.action) {
    case "validate_question": {
      const { question, language } = parsed.data.payload;
      const result = validateQuestionText(question, language);
      return apiSuccess(result);
    }

    case "write_job_description": {
      const p = parsed.data.payload;
      const roleId = crypto.randomUUID();

      const stageAlignmentNotes =
        p.startup_stage === "idea" || p.startup_stage === "prototype"
          ? `Stage alignment (${p.startup_stage}): Role focuses on high ambiguity tolerance, hands-on craft, and rapid iteration rather than managing teams.`
          : `Stage alignment (${p.startup_stage}): Role focuses on process scalability, operational reliability, and domain leadership.`;

      const jdResult: JobDescriptionResult = {
        roleId,
        title: sanitizeForPrompt(p.role_title),
        department: sanitizeForPrompt(p.department),
        summaryParagraph: `We are looking for an entrepreneurial ${p.role_title} to join our ${p.startup_stage}-stage team, driving key initiatives in ${p.department}.`,
        responsibilities: [
          `Lead technical and execution ownership of core ${p.department} deliverables.`,
          "Rapidly iterate and validate hypotheses directly with user feedback.",
          "Collaborate cross-functionally with product and founding leaders.",
        ],
        mustHaveRequirements: p.must_have_skills.map((s) => sanitizeForPrompt(s)),
        niceToHaveRequirements: (p.nice_to_have_skills || []).map((s) => sanitizeForPrompt(s)),
        compensationPhrase:
          p.language === "arabic"
            ? "راتب مجزٍ يتماشى مع مؤشرات السوق وحصة ملكية تنافسية"
            : "Competitive base compensation with performance-based equity package",
        stageAlignmentNotes,
        contextPatch: {
          openRoles: {
            [roleId]: {
              id: roleId,
              title: p.role_title,
              department: p.department,
              status: "open",
              mustHaveSkills: p.must_have_skills,
              niceToHaveSkills: p.nice_to_have_skills || [],
              openedAt: new Date().toISOString(),
            },
          },
        },
      };

      // Patch CompanyContext
      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        openRoles: [
          {
            id: roleId,
            title: p.role_title,
            department: p.department,
            status: "open",
            mustHaveSkills: p.must_have_skills,
            niceToHaveSkills: p.nice_to_have_skills || [],
            openedAt: new Date().toISOString(),
          },
        ],
      });

      return apiSuccess(jdResult);
    }

    case "build_question_bank": {
      const p = parsed.data.payload;
      const questions: QuestionBankResult["questions"] = [];
      const coverageReport: QuestionBankResult["coverageReport"] = [];

      for (const dim of p.evaluation_dimensions) {
        let generatedCount = 0;
        for (let i = 1; i <= p.questions_per_dimension; i++) {
          const qText = `Tell me about a specific time when you demonstrated ${dim.dimension}. What was the situation, your exact contribution, and the measurable outcome?`;
          const validation = validateQuestionText(qText, "english");
          questions.push({
            id: crypto.randomUUID(),
            dimension: dim.dimension,
            question: qText,
            rationale: `Assesses ${dim.dimension} against criteria: ${dim.passCriteria}`,
            starProbeFollowUp: "What specific metric or feedback showed that the action was successful?",
            validationStatus: validation.status,
            rejectionReason: validation.rejectionReason,
          });
          generatedCount++;
        }
        coverageReport.push({
          dimension: dim.dimension,
          questionsGenerated: generatedCount,
        });
      }

      const rubricResult: QuestionBankResult = {
        roleId: p.role_id,
        interviewStage: p.interview_stage,
        questions,
        coverageReport,
      };

      await persistContextIfScoped(contextService, p.workspace_id, p.startup_id, {
        hiringRubrics: [
          {
            roleId: p.role_id,
            evaluationDimensions: p.evaluation_dimensions.map((d) => ({
              dimension: d.dimension,
              weight: d.weight,
              passCriteria: d.passCriteria,
            })),
            minimumPassScore: 70,
          },
        ],
      });

      return apiSuccess(rubricResult);
    }

    case "score_response": {
      const p = parsed.data.payload;
      const sanitizedResponse = sanitizeForPrompt(p.candidate_response);
      const passCriteriaMet =
        sanitizedResponse.length >= 80 && !/i don'?t know|not sure/i.test(sanitizedResponse);
      const score = passCriteriaMet ? 85 : 45;

      const scoreResult: InterviewScoreResult = {
        candidateId: p.candidate_id,
        dimension: p.evaluation_dimension,
        score,
        rubricPassCriteriaMet: passCriteriaMet,
        evidenceQuotes: [sanitizedResponse.slice(0, 150)],
        assessorNotes: passCriteriaMet
          ? `Candidate demonstrated concrete evidence meeting criteria: ${p.rubric_pass_criteria}`
          : `Candidate response lacked required depth for: ${p.rubric_pass_criteria}`,
        contextPatch: {
          candidates: {
            [p.candidate_id]: {
              lastScore: score,
              dimension: p.evaluation_dimension,
            },
          },
        },
      };

      return apiSuccess(scoreResult);
    }

    case "synthesize_feedback": {
      const p = parsed.data.payload;
      const scores = p.stage_scores.map((s) => s.score);
      const avgScore = Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
      const recommendation = avgScore >= 75 ? "hire" : avgScore >= 60 ? "further_interview" : "reject";

      return apiSuccess({
        candidateId: p.candidate_id,
        roleId: p.role_id,
        compositeScore: avgScore,
        recommendation,
        stageBreakdown: p.stage_scores,
        strengths: p.stage_scores.filter((s) => s.score >= 75).map((s) => s.dimension),
        concerns: p.stage_scores.filter((s) => s.score < 60).map((s) => s.dimension),
      });
    }

    case "draft_offer_letter": {
      const p = parsed.data.payload;
      const isArabic = p.language === "arabic";

      const letterText = isArabic
        ? `يسعدنا أن نقدم لك عرض عمل للانضمام إلى فريقنا. الراتب الأساسي المتفق عليه هو ${p.base_salary_egp.toLocaleString()} جنيه مصري شهرياً، مع تاريخ بدء متوقع في ${p.start_date}.`
        : `We are pleased to extend an offer of employment. Your starting base salary will be EGP ${p.base_salary_egp.toLocaleString()} with a commencement date of ${p.start_date}. ${p.equity_pct ? `You will also be awarded ${p.equity_pct}% equity subject to standard vesting.` : ""}`;

      return apiSuccess({
        candidateId: p.candidate_id,
        roleId: p.role_id,
        candidateName: p.candidate_full_name,
        offerLetter: letterText,
        language: p.language,
        baseSalaryEgp: p.base_salary_egp,
        startDate: p.start_date,
      });
    }
  }
}
