/**
 * HR Interview Agent — tool schemas.
 *
 * Survey Guard logic (from packages/skills/survey-designer) is reused here
 * to validate interview questions before they reach candidates. The same
 * "no leading / no hypothetical-only" rule applies — bias in hiring is as
 * damaging as bias in market research.
 *
 * DSH pattern: model-facing tool contracts only. Executors in the agent route.
 */

import { z } from "zod";

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// F-030: STAR SCORING RUBRIC (Deterministic Score Mapping)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

export const STAR_RUBRIC = {
  1: { situation: false, task: false, action: false, result: false, learning: false },
  2: { situation: true, task: false, action: false, result: false, learning: false },
  3: { situation: true, task: true, action: true, result: false, learning: false },
  4: { situation: true, task: true, action: true, result: true, learning: false },
  5: { situation: true, task: true, action: true, result: true, learning: true },
} as const;

export interface STARComponents {
  situation: boolean;
  task: boolean;
  action: boolean;
  result: boolean;
  learning: boolean;
}

/**
 * Deterministic STAR scorer: maps LLM-extracted components to rubric score.
 * Input: boolean flags (extracted by LLM)
 * Output: score 1-5 (deterministic mapping)
 */
export function computeSTARScore(components: STARComponents): {
  score: number;
  justification: string;
} {
  let score = 1;
  
  if (components.situation) score = 2;
  if (components.situation && components.task && components.action) score = 3;
  if (components.situation && components.task && components.action && components.result) score = 4;
  if (components.situation && components.task && components.action && components.result && components.learning) score = 5;
  
  return {
    score,
    justification: `Rubric criteria met: ${JSON.stringify(components)}`,
  };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// ── Shared value objects ───────────────────────────────────────────────────────

const evaluationDimensionSchema = z.object({
  dimension: z.string().min(2).max(100),
  /** All weights in a rubric must sum to 1.0 — validated at the executor. */
  weight: z.number().min(0.05).max(0.5),
  passCriteria: z.string().min(10).max(300),
});

const interviewStageSchema = z.enum([
  "screen",
  "technical",
  "values",
  "offer",
]);

// ── Argument schemas ───────────────────────────────────────────────────────────

export const writeJobDescriptionArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  role_title: z.string().min(2).max(200),
  department: z.string().min(2).max(100),
  must_have_skills: z.array(z.string().min(2).max(100)).min(1).max(10),
  nice_to_have_skills: z.array(z.string().min(2).max(100)).max(5).optional(),
  /**
   * Company stage matters: a "great communicator" at idea-stage means
   * something very different than at scaling-stage.
   */
  startup_stage: z.enum(["idea", "prototype", "live", "scaling"]),
  language: z.enum(["arabic", "english", "bilingual"]),
});

export const buildQuestionBankArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  role_id: z.string().uuid(),
  interview_stage: interviewStageSchema,
  /**
   * Evaluation dimensions from the role's hiring rubric.
   * Questions are generated per dimension so coverage is guaranteed.
   */
  evaluation_dimensions: z.array(evaluationDimensionSchema).min(1).max(8),
  questions_per_dimension: z.number().int().min(1).max(5),
  /** Output language for generated question text. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const validateInterviewQuestionArgs = z.object({
  question: z.string().min(5).max(500),
  language: z.enum(["arabic", "english"]),
});

export const scoreInterviewResponseArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  candidate_id: z.string().uuid(),
  role_id: z.string().uuid(),
  interview_stage: interviewStageSchema,
  question: z.string().min(5).max(500),
  candidate_response: z.string().min(1).max(5000),
  evaluation_dimension: z.string().min(2).max(100),
  rubric_pass_criteria: z.string().min(10).max(300),
  /** Output language for assessor notes. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const synthesizeCandidateFeedbackArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  candidate_id: z.string().uuid(),
  role_id: z.string().uuid(),
  /**
   * All score records collected across this candidate's interview stages.
   * At least one stage must be present to synthesize.
   */
  stage_scores: z.array(
    z.object({
      stage: interviewStageSchema,
      dimension: z.string(),
      score: z.number().min(0).max(100),
      assessorNotes: z.string().max(1000),
    })
  ).min(1),
  /** Output language for feedback summary text. */
  language: z.enum(["arabic", "english"]).optional(),
});

export const draftOfferLetterArgs = z.object({
  workspace_id: z.string().uuid(),
  startup_id: z.string().uuid(),
  candidate_id: z.string().uuid(),
  role_id: z.string().uuid(),
  candidate_full_name: z.string().min(2).max(200),
  base_salary_egp: z.number().int().min(0),
  equity_pct: z.number().min(0).max(100).optional(),
  start_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  language: z.enum(["arabic", "english"]),
});

// ── Result shapes ─────────────────────────────────────────────────────────────

export interface JobDescriptionResult {
  roleId: string;
  title: string;
  department: string;
  summaryParagraph: string;
  responsibilities: string[];
  mustHaveRequirements: string[];
  niceToHaveRequirements: string[];
  compensationPhrase: string;
  stageAlignmentNotes: string; // Why these criteria fit THIS stage
  contextPatch: {
    openRoles: object;
  };
}

export interface QuestionBankResult {
  roleId: string;
  interviewStage: string;
  questions: Array<{
    id: string;
    dimension: string;
    question: string;
    rationale: string;
    starProbeFollowUp: string; // e.g. "Tell me more about the outcome"
    validationStatus: "approved" | "rejected";
    rejectionReason?: string;
  }>;
  coverageReport: Array<{
    dimension: string;
    questionsGenerated: number;
    coverageGap?: string;
  }>;
}

export interface QuestionValidationResult {
  question: string;
  status: "approved" | "rejected";
  /** Why: leading / hypothetical_only / past_behavior_anchor_missing */
  rejectionReason?: string;
  rewriteSuggestion?: string;
}

export interface InterviewScoreResult {
  candidateId: string;
  dimension: string;
  score: number; // 0–100
  rubricPassCriteriaMet: boolean;
  evidenceQuotes: string[];
  assessorNotes: string;
  /** This rule based signal is not a validated hiring assessment. */
  evaluationMethod: "heuristic_star_structure";
  requiresHumanReview: true;
  // F-030: STAR scoring details
  starScore?: number; // 1-5 (only for behavioral questions)
  starComponents?: STARComponents; // LLM-extracted boolean flags
  starJustification?: string; // Rubric criteria met explanation
  contextPatch: {
    candidates: object;
  };
}

export interface CandidateFeedbackResult {
  candidateId: string;
  roleId: string;
  overallScore: number; // 0–100
  recommendation: "hire" | "hold" | "reject";
  /** Threshold output is decision support only; a human must make the hiring decision. */
  requiresHumanReview: true;
  strengthSummary: string;
  developmentAreas: string;
  dimensionBreakdown: Array<{
    dimension: string;
    score: number;
    weight: number;
    weightedContribution: number;
  }>;
  contextPatch: {
    candidates: object;
  };
}

export interface OfferLetterResult {
  candidateId: string;
  letterText: string; // Full formatted letter
  keyTermsSummary: {
    role: string;
    baseSalaryEgp: number;
    equityPct?: number;
    startDate: string;
  };
}

// ── Tool registry export ──────────────────────────────────────────────────────

export const HR_INTERVIEW_TOOL_SCHEMAS = {
  write_job_description: writeJobDescriptionArgs,
  build_question_bank: buildQuestionBankArgs,
  validate_interview_question: validateInterviewQuestionArgs,
  score_interview_response: scoreInterviewResponseArgs,
  synthesize_candidate_feedback: synthesizeCandidateFeedbackArgs,
  draft_offer_letter: draftOfferLetterArgs,
} as const;

export type HrInterviewToolName = keyof typeof HR_INTERVIEW_TOOL_SCHEMAS;
