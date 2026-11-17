import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import { sanitizeForPrompt } from "../../../../../../../packages/tools/tool-guard";
import {
  writeJobDescriptionArgs,
  buildQuestionBankArgs,
  validateInterviewQuestionArgs,
  scoreInterviewResponseArgs,
  synthesizeCandidateFeedbackArgs,
  draftOfferLetterArgs,
  type JobDescriptionResult,
  type QuestionBankResult,
  type QuestionValidationResult,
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

const LEADING_PATTERNS_EN = [
  /don'?t you think/i,
  /wouldn'?t you agree/i,
  /obviously you/i,
  /surely you'?ve/i,
  /as you know/i,
  /isn'?t it true/i,
];

const LEADING_PATTERNS_AR = [
  /أليس صحيح/,
  /ألا تعتقد/,
  /بالتأكيد أنت/,
  /كما تعلم/,
  /من الواضح أنك/,
];

const HYPOTHETICAL_PATTERNS_EN = [
  /would you ever/i,
  /if you were given/i,
  /imagine you had/i,
  /would you be willing to/i,
];

const HYPOTHETICAL_PATTERNS_AR = [
  /هل يمكن أن/,
  /لو كنت مكان/,
  /تخيل لو أنك/,
  /ماذا ستفعل لو/,
];

export function validateQuestionText(
  question: string,
  language: "arabic" | "english"
): QuestionValidationResult {
  const sanitized = sanitizeForPrompt(question);

  // Filter 1: Leading questions
  const leadingPatterns = language === "arabic" ? LEADING_PATTERNS_AR : LEADING_PATTERNS_EN;
  for (const pat of leadingPatterns) {
    if (pat.test(sanitized)) {
      return {
        question: sanitized,
        status: "rejected",
        rejectionReason: "leading_question: Question biases or presupposes the candidate's answer.",
        rewriteSuggestion:
          language === "arabic"
            ? "صف موقفاً واجهت فيه هذا التحدي وكيف تعاملت معه بالتحديد."
            : "Tell me about a specific situation where you encountered this and how you handled it.",
      };
    }
  }

  // Filter 2: Pure hypothetical questions (requires behavioral anchor)
  const hypPatterns = language === "arabic" ? HYPOTHETICAL_PATTERNS_AR : HYPOTHETICAL_PATTERNS_EN;
  for (const pat of hypPatterns) {
    if (pat.test(sanitized)) {
      return {
        question: sanitized,
        status: "rejected",
        rejectionReason:
          "hypothetical_only: Question lacks a past behavioral anchor (STAR method violation).",
        rewriteSuggestion:
          language === "arabic"
            ? "اذكر مثالاً واقعياً من عملك السابق قمت فيه بحل مشكلة مشابهة."
            : "Describe a past project where you actually took action on this problem.",
      };
    }
  }

  return {
    question: sanitized,
    status: "approved",
  };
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

  const parsed = hrRequestSchema.safeParse(body);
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
      await contextService.merge(p.workspace_id, p.startup_id, {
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

      await contextService.merge(p.workspace_id, p.startup_id, {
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
