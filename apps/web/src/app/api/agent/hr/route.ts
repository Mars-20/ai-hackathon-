import { NextRequest } from "next/server";
import { z } from "zod";
import { apiSuccess, apiError, apiRateLimited } from "@/lib/api-response";
import { checkRateLimit, resolveRateLimitKey, getClientIp } from "@/lib/rate-limit";
import { getCompanyContextService } from "@/lib/company-context-helper";
import {
  clampText,
  detectLanguageFromText,
  FALLBACK_WORKSPACE_ID,
  persistContextIfScoped,
  resolveUiContextIds,
} from "@/lib/agent/ui-adapter";
import { sanitizeForPrompt } from "../../../../../../../packages/tools/tool-guard";
import { validateQuestionText } from "@/lib/hr-question-validation";
import { checkSkillEnabled } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import { authorizeStartupScope } from "@/lib/agent/startup-scope-access";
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
  type CandidateFeedbackResult,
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

// ── STAR rubric scoring helpers ───────────────────────────────────────────────

/**
 * Scores a candidate response against the STAR framework (0–25 per element).
 * Also checks keyword overlap with rubric_pass_criteria.
 * Returns a numeric score in [0, 100].
 */
function computeStarScore(response: string, rubricPassCriteria: string): number {
  const text = response.toLowerCase();

  // STAR element signals — each worth up to 25 points
  const situationSignals = [
    "when i", "at my previous", "in my last", "i was working", "the situation was",
    "while at", "during my time", "i was responsible", "the project involved",
    "عندما كنت", "في وظيفتي السابقة", "كنت أعمل", "في مشروع",
  ];
  const taskSignals = [
    "my role was", "i needed to", "my task was", "i was asked to", "i had to",
    "it was my responsibility", "the goal was", "i was assigned",
    "دوري كان", "كان علي", "مهمتي كانت", "كنت مسؤولاً عن",
  ];
  const actionSignals = [
    "i decided", "i took", "i implemented", "i built", "i led", "i created",
    "i designed", "i reached out", "i analysed", "i resolved", "i introduced",
    "قررت", "نفذت", "بنيت", "قدت", "أنشأت", "صممت", "حللت",
  ];
  const resultSignals = [
    "as a result", "which led to", "this resulted in", "we achieved", "the outcome",
    "we improved", "we reduced", "we increased", "i increased", "i reduced",
    "النتيجة كانت", "مما أدى إلى", "حققنا", "تحسن", "انخفض", "ارتفع",
    "%", "percent", "saved", "reduced by", "grew by",
  ];

  const scoreElement = (signals: string[]): number =>
    signals.some((s) => text.includes(s)) ? 25 : 0;

  const starScore =
    scoreElement(situationSignals) +
    scoreElement(taskSignals) +
    scoreElement(actionSignals) +
    scoreElement(resultSignals);

  // Bonus: keyword overlap with rubric_pass_criteria (up to 10 bonus points, capped at 100)
  const criteriaKeywords = rubricPassCriteria
    .toLowerCase()
    .split(/\W+/)
    .filter((w) => w.length > 4);
  const matchCount = criteriaKeywords.filter((kw) => text.includes(kw)).length;
  const criteriaBonus = criteriaKeywords.length > 0
    ? Math.min(10, Math.round((matchCount / criteriaKeywords.length) * 10))
    : 0;

  return Math.min(100, starScore + criteriaBonus);
}

// ── Question generation helpers ───────────────────────────────────────────────

/**
 * Returns a stage-appropriate, dimension-specific interview question.
 * Avoids the single-template bug where all questions were identical.
 * Bilingual: Arabic output when lang === "arabic".
 */
function buildQuestionForStageAndDimension(
  stage: string,
  dimension: string,
  passCriteria: string,
  index: number,
  lang: "arabic" | "english" = "english"
): string {
  const dimLower = dimension.toLowerCase();
  const isAr = lang === "arabic";

  if (stage === "offer") {
    // Offer stage → motivation and expectation questions, NOT STAR behavioural
    const offerQuestionsEn = [
      `What specifically excites you about this role in terms of ${dimension}?`,
      `How do you see yourself contributing to ${dimension} in your first 90 days?`,
      `What are your expectations regarding ${dimension} support and growth here?`,
    ];
    const offerQuestionsAr = [
      `إيه اللي بيحمّسك تحديداً في الدور ده من ناحية ${dimension}؟`,
      `شايف نفسك بتهتم بإيه في ${dimension} خلال أول ٩٠ يوم؟`,
      `متوقعاتك إيه بخصوص دعم ونمو ${dimension} هنا؟`,
    ];
    const qs = isAr ? offerQuestionsAr : offerQuestionsEn;
    return qs[index % qs.length];
  }

  if (stage === "phone_screen" || stage === "initial") {
    return isAr
      ? `تحب تحكي لينا باختصار عن خبرتك في ${dimension}؟ وإيه أهم موقف أثّرت فيه؟`
      : `Can you briefly walk me through your experience with ${dimension}? What was the most impactful situation?`;
  }

  if (stage === "case_study" || stage === "technical") {
    if (
      dimLower.includes("technical") ||
      dimLower.includes("engineering") ||
      dimLower.includes("coding")
    ) {
      return isAr
        ? (index === 0
            ? `احكِ لينا عن مشكلة تقنية حقيقية حللتها بخصوص ${dimension}. إيه كان أسلوبك وإيه اللي قِستَه؟`
            : `خُدنا في المفاضلات اللي فكرت فيها وأنت بتحل تحدي ${dimension}. إيه اللي كنت هتعمله بشكل مختلف النهارده؟`)
        : (index === 0
            ? `Describe a specific technical problem you solved that relates to ${dimension}. What was your approach and what did you measure?`
            : `Walk me through the trade-offs you considered when solving a ${dimension} challenge. What would you do differently today?`);
    }
    return isAr
      ? (index === 0
          ? `جيب مثال ملموس لما ${dimension} بتاعتك غيّرت نتيجة بشكل مباشر. إيه النتيجة المقيسة؟`
          : `احكِ عن فشل بخصوص ${dimension}. اتعلمت إيه وغيّرت أسلوبك إزاي؟`)
      : (index === 0
          ? `Give a concrete example of a time your ${dimension} directly changed an outcome. What was the measurable result?`
          : `Describe a failure related to ${dimension}. What did you learn and how did you change your approach?`);
  }

  // Default: behavioural STAR for final / cultural fit / general
  if (isAr) {
    return index === 0
      ? `احكِ لينا عن مرة محددة أظهرت فيها ${dimension}. إيه كان الموقف، ودورك بالظبط، والنتيجة المقيسة؟`
      : `وصف أصعب موقف واجهته بخصوص ${dimension}. اتعاملت معاه إزاي، وإيه المعايير دي: "${passCriteria.slice(0, 80)}" اللي وجّهت أسلوبك؟`;
  }
  return index === 0
    ? `Tell me about a specific time when you demonstrated ${dimension}. What was the situation, your exact contribution, and the measurable outcome?`
    : `Describe the most challenging situation you faced regarding ${dimension}. How did you handle it, and what criteria: "${passCriteria.slice(0, 80)}" specifically guided your approach?`;
}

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
        language: language === "arabic" ? "arabic" : "english",
      },
    };
  }
  if (task === "offer") {
    const candidateName = clampText(raw.candidate_name, "Candidate", 2, 120);
    const parsedSalary = Number(raw.base_salary_egp);
    const salary = Number.isFinite(parsedSalary) && parsedSalary > 0 ? parsedSalary : 15000;

    // C-5: Enforce start date ≥ 7 days from now
    const minStart = new Date(Date.now() + 7 * 86400000);
    let startDate: string;
    if (raw.start_date) {
      const supplied = new Date(String(raw.start_date));
      startDate = !isNaN(supplied.getTime()) && supplied >= minStart
        ? supplied.toISOString().split("T")[0]
        : minStart.toISOString().split("T")[0];
    } else {
      startDate = new Date(Date.now() + 14 * 86400000).toISOString().split("T")[0];
    }

    return {
      action: "draft_offer_letter",
      payload: {
        workspace_id,
        startup_id,
        candidate_id: crypto.randomUUID(),
        candidate_full_name: candidateName,
        role_id: crypto.randomUUID(),
        base_salary_egp: salary,
        start_date: startDate,
        language: language === "bilingual" ? "english" : language,
      },
    };
  }

  return raw;
}

export async function POST(req: NextRequest) {
  // ── 1. Authentication — must be first; unauthenticated callers get 401 ──────
  const { createServerSupabaseClient } = await import("@/lib/supabase/server");
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return apiError("UNAUTHORIZED", "Authentication required", { status: 401 });
  }

  // ── 2. Rate limiting — keyed by authenticated user id ──────────────────────
  const ip = getClientIp(req.headers);
  const rateKey = resolveRateLimitKey({ userId: user.id, ip, route: "/api/agent/hr" });
  const rateLimit = await checkRateLimit({ key: rateKey });
  if (rateLimit.limited) {
    return apiRateLimited(rateLimit.retryAfter);
  }

  // ── 3. Parse body ──────────────────────────────────────────────────────────
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return apiError("INVALID_JSON", "Invalid JSON request body", { status: 400 });
  }

  // 3a. Adapt simple UI payload → full action/payload schema
  const adapted = adaptHrUiPayload(body);

  const parsed = hrRequestSchema.safeParse(adapted);
  if (!parsed.success) {
    return apiError("VALIDATION_ERROR", "Invalid HR agent request parameters", {
      status: 400,
      details: parsed.error.flatten(),
    });
  }

  const scopedPayload = "workspace_id" in parsed.data.payload
    ? parsed.data.payload as { workspace_id: string; startup_id: string }
    : null;
  let skillWorkspaceId: string | null = null;
  if (scopedPayload) {
    const authorized = await authorizeStartupScope(
      supabase,
      user.id,
      scopedPayload.workspace_id,
      scopedPayload.startup_id,
    );
    if (!authorized) {
      return apiError("FORBIDDEN", "You cannot use HR tools for this workspace startup", { status: 403 });
    }
    skillWorkspaceId = scopedPayload.workspace_id === FALLBACK_WORKSPACE_ID
      ? await resolveEffectiveWorkspaceId(supabase, user.id, "")
      : scopedPayload.workspace_id;
  } else {
    // Question validation is stateless, but still belongs to the workspace's
    // HR feature entitlement.
    skillWorkspaceId = await resolveEffectiveWorkspaceId(supabase, user.id, "");
  }

  if (!skillWorkspaceId) {
    return apiError("WORKSPACE_REQUIRED", "A workspace is required to use HR tools", { status: 403 });
  }
  const skillCheck = await checkSkillEnabled(skillWorkspaceId, "hr-social");
  if (skillCheck.available === false) {
    return apiError("SKILL_CHECK_UNAVAILABLE", "Skill entitlement checks are temporarily unavailable", { status: 503 });
  }
  if (!skillCheck.enabled) {
    return apiError("SKILL_NOT_ENABLED", skillCheck.reason || "HR and Social tools are not enabled for this workspace", { status: 403 });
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
      const isArabic = p.language === "arabic" || p.language === "bilingual";

      const stageAlignmentNotes =
        p.startup_stage === "idea" || p.startup_stage === "prototype"
          ? (isArabic
              ? `ملاءمة المرحلة (${p.startup_stage}): الدور بيركز على تحمّل الغموض العالي، والحِرَفية العملية المباشرة، والتكرار السريع — مش إدارة فرق.`
              : `Stage alignment (${p.startup_stage}): Role focuses on high ambiguity tolerance, hands-on craft, and rapid iteration rather than managing teams.`)
          : (isArabic
              ? `ملاءمة المرحلة (${p.startup_stage}): الدور بيركز على قابلية توسّع العمليات، والاعتمادية التشغيلية، والقيادة في المجال.`
              : `Stage alignment (${p.startup_stage}): Role focuses on process scalability, operational reliability, and domain leadership.`);

      const responsibilities = isArabic
        ? [
            `قيادة الملكية التقنية والتنفيذية لملفات ${sanitizeForPrompt(p.department)} الأساسية.`,
            "التكرار السريع والتحقق من الفرضيات مباشرة من تغذية المستخدمين.",
            "التعاون بين الوظائف مع المنتج والقيادة المؤسِّسة.",
          ]
        : [
            `Lead technical and execution ownership of core ${sanitizeForPrompt(p.department)} deliverables.`,
            "Rapidly iterate and validate hypotheses directly with user feedback.",
            "Collaborate cross-functionally with product and founding leaders.",
          ];

      const jdResult: JobDescriptionResult = {
        roleId,
        title: sanitizeForPrompt(p.role_title),
        department: sanitizeForPrompt(p.department),
        summaryParagraph: isArabic
          ? `بندور على ${sanitizeForPrompt(p.role_title)} عنده روح ريادية للانضمام لفريقنا في مرحلة ${p.startup_stage}، وقيادة مبادرات أساسية في ${sanitizeForPrompt(p.department)}.`
          : `We are looking for an entrepreneurial ${sanitizeForPrompt(p.role_title)} to join our ${p.startup_stage}-stage team, driving key initiatives in ${sanitizeForPrompt(p.department)}.`,
        responsibilities,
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

      // M3: Validate that dimension weights sum to 1.0 (±0.01 tolerance)
      const weightSum = p.evaluation_dimensions.reduce((sum, d) => sum + d.weight, 0);
      if (Math.abs(weightSum - 1.0) > 0.01) {
        return apiError(
          "INVALID_WEIGHTS",
          `Evaluation dimension weights must sum to 1.0 (got ${weightSum.toFixed(3)}). Adjust weights before building the question bank.`,
          { status: 400 }
        );
      }

      const questions: QuestionBankResult["questions"] = [];
      const coverageReport: QuestionBankResult["coverageReport"] = [];
      const qLang = p.language ?? "english";

      for (const dim of p.evaluation_dimensions) {
        let generatedCount = 0;
        for (let i = 0; i < p.questions_per_dimension; i++) {
          // Stage-aware, dimension-specific, bilingual question generation
          const qText = buildQuestionForStageAndDimension(
            p.interview_stage,
            dim.dimension,
            dim.passCriteria,
            i,
            qLang
          );
          const validation = validateQuestionText(qText, qLang);
          questions.push({
            id: crypto.randomUUID(),
            dimension: dim.dimension,
            question: qText,
            rationale: qLang === "arabic"
              ? `بيقيّم ${dim.dimension} (الوزن: ${dim.weight}) وفق المعايير: ${dim.passCriteria}`
              : `Assesses ${dim.dimension} (weight: ${dim.weight}) against criteria: ${dim.passCriteria}`,
            starProbeFollowUp:
              p.interview_stage === "offer"
                ? (qLang === "arabic"
                    ? "النجاح في المجال ده بعد ٦ شهور شكله إيه عندك؟"
                    : "What does success look like for you in this area after 6 months?")
                : (qLang === "arabic"
                    ? "إيه المقياس أو التغذية الراجعة اللي أثبتت إن الإجراء نجح؟"
                    : "What specific metric or feedback showed that the action was successful?"),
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
      const isAr = p.language === "arabic";

      // STAR rubric scoring — replaces the binary length heuristic
      const score = computeStarScore(sanitizedResponse, p.rubric_pass_criteria);
      const rubricPassCriteriaMet = score >= 60;

      const scoreResult: InterviewScoreResult = {
        candidateId: p.candidate_id,
        dimension: p.evaluation_dimension,
        score,
        rubricPassCriteriaMet,
        evidenceQuotes: [sanitizedResponse.slice(0, 150)],
        evaluationMethod: "heuristic_star_structure",
        requiresHumanReview: true,
        assessorNotes: isAr
          ? (rubricPassCriteriaMet
              ? `تغطية STAR كافية. الدرجة ${score}/100. المعايير المحققة: ${p.rubric_pass_criteria}`
              : `تغطية STAR غير كافية. الدرجة ${score}/100. ناقص أدلة بخصوص: ${p.rubric_pass_criteria}`)
          : (rubricPassCriteriaMet
              ? `STAR coverage sufficient. Score ${score}/100. Criteria met: ${p.rubric_pass_criteria}`
              : `STAR coverage insufficient. Score ${score}/100. Missing evidence for: ${p.rubric_pass_criteria}`),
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

      // M1: Load rubric weights from CompanyContext if available
      let weightedScore: number;
      try {
        const ctx = await contextService.get(p.workspace_id, p.startup_id);
        const rubric = ctx?.hiringRubrics?.find(
          (r: { roleId: string }) => r.roleId === p.role_id
        );

        if (rubric?.evaluationDimensions) {
          // Validate weights sum
          const dims: Array<{ dimension: string; weight: number }> = rubric.evaluationDimensions;
          const wSum = dims.reduce((acc: number, d: { weight: number }) => acc + d.weight, 0);
          if (Math.abs(wSum - 1.0) > 0.01) {
            return apiError(
              "INVALID_WEIGHTS",
              `Rubric weights for role ${p.role_id} sum to ${wSum.toFixed(3)}, not 1.0. Fix rubric before synthesizing feedback.`,
              { status: 400 }
            );
          }
          // Weighted composite: Σ(score × weight)
          weightedScore = Math.round(
            p.stage_scores.reduce((acc, s) => {
              const dim = dims.find(
                (d: { dimension: string }) =>
                  d.dimension.toLowerCase() === s.dimension.toLowerCase()
              );
              const w = dim?.weight ?? 1 / p.stage_scores.length;
              return acc + s.score * w;
            }, 0)
          );
        } else {
          // Fallback: simple average when no rubric loaded
          weightedScore = Math.round(
            p.stage_scores.reduce((a, b) => a + b.score, 0) / p.stage_scores.length
          );
        }
      } catch {
        // If context fetch fails, fall back to plain average rather than blocking
        weightedScore = Math.round(
          p.stage_scores.reduce((a, b) => a + b.score, 0) / p.stage_scores.length
        );
      }

      // H1: Use valid recommendation values only: "hire" | "hold" | "reject"
      // "further_interview" is NOT a valid CandidateFeedbackResult recommendation
      const recommendation: CandidateFeedbackResult["recommendation"] =
        weightedScore >= 75 ? "hire" : weightedScore >= 60 ? "hold" : "reject";

      const strengths = p.stage_scores.filter((s) => s.score >= 75).map((s) => s.dimension);
      const concerns = p.stage_scores.filter((s) => s.score < 60).map((s) => s.dimension);

      // Build dimension breakdown with weights (from rubric if available, else equal split)
      let rubricDims: Array<{ dimension: string; weight: number }> = [];
      try {
        const ctx = await contextService.get(p.workspace_id, p.startup_id);
        rubricDims = ctx?.hiringRubrics?.find(
          (r: { roleId: string }) => r.roleId === p.role_id
        )?.evaluationDimensions ?? [];
      } catch { /* ignore */ }

      const dimensionBreakdown = p.stage_scores.map((s) => {
        const rubricDim = rubricDims.find(
          (d) => d.dimension.toLowerCase() === s.dimension.toLowerCase()
        );
        const weight = rubricDim?.weight ?? (1 / p.stage_scores.length);
        return {
          dimension: s.dimension,
          score: s.score,
          weight,
          weightedContribution: Math.round(s.score * weight * 100) / 100,
        };
      });

      const feedbackLang = p.language ?? "english";
      const isArFb = feedbackLang === "arabic";

      const feedbackResult: CandidateFeedbackResult = {
        candidateId: p.candidate_id,
        roleId: p.role_id,
        overallScore: weightedScore,
        recommendation,
        requiresHumanReview: true,
        strengthSummary: strengths.length > 0
          ? (isArFb
              ? `أداء قوي في: ${strengths.join("، ")}.`
              : `Strong performance in: ${strengths.join(", ")}.`)
          : (isArFb
              ? "مفيش أبعاد وصلت فوق حد التعيين (75)."
              : "No dimensions scored above the hire threshold (75)."),
        developmentAreas: concerns.length > 0
          ? (isArFb
              ? `محتاج تطوير في: ${concerns.join("، ")}.`
              : `Needs improvement in: ${concerns.join(", ")}.`)
          : (isArFb
              ? "مفيش مخاوف تطوير جوهرية."
              : "No significant development concerns identified."),
        dimensionBreakdown,
        contextPatch: {
          candidates: {
            [p.candidate_id]: {
              compositeScore: weightedScore,
              lastEvaluatedAt: new Date().toISOString(),
            },
          },
        },
      };

      return apiSuccess(feedbackResult);
    }

    case "draft_offer_letter": {
      const p = parsed.data.payload;

      // L1: Enforce start date ≥ 7 days from now at the full action/payload path
      const minStart = new Date(Date.now() + 7 * 86400000);
      if (new Date(p.start_date) < minStart) {
        return apiError(
          "INVALID_START_DATE",
          `Offer start date must be at least 7 days from today. Minimum: ${minStart.toISOString().split("T")[0]}`,
          { status: 400 }
        );
      }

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
