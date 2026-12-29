// ─────────────────────────────────────────────────────────────────────────────
// Conversational Survey Engine & Primary Evidence Pipeline
// ─────────────────────────────────────────────────────────────────────────────

import crypto from "crypto";
import { redactPiiString } from "./skills-helpers";

export interface SurveyQuestion {
  id: string;
  text: string;
  type?: string;
  is_leading?: boolean;
  warning?: string;
  assumption_id?: string;
}

export interface Survey {
  id: string;
  startup_id: string;
  workspace_id?: string | null;
  experiment_id?: string | null;
  token: string;
  title: string;
  description?: string | null;
  questions: SurveyQuestion[];
  status: "active" | "paused" | "closed";
  response_count: number;
  created_at: string;
  updated_at: string;
}

export interface SurveyResponseItem {
  question_id: string;
  question_text: string;
  answer_text: string;
}

export interface SurveyResponse {
  id: string;
  survey_id: string;
  session_id?: string | null;
  answers: SurveyResponseItem[];
  respondent_name?: string | null;
  respondent_contact?: string | null;
  time_spent_seconds?: number;
  computed_rung: number;
  created_at: string;
}

export interface SurveyQuestionAnalysis {
  question_id: string;
  question_text: string;
  answer_count: number;
  examples: string[];
}

/** A bounded, source-preserving digest; no contact fields or inferred sentiment. */
export function analyzeSurveyResponses(
  questions: SurveyQuestion[],
  responses: Array<{ answers?: unknown }>,
): SurveyQuestionAnalysis[] {
  const byId = new Map<string, SurveyQuestionAnalysis>();
  for (const question of questions) {
    if (!question || typeof question.id !== "string" || typeof question.text !== "string") continue;
    byId.set(question.id, {
      question_id: question.id,
      question_text: redactPiiString(question.text).slice(0, 200),
      answer_count: 0,
      examples: [],
    });
  }
  for (const response of responses) {
    if (!Array.isArray(response.answers)) continue;
    const seen = new Set<string>();
    for (const item of response.answers) {
      if (!item || typeof item !== "object") continue;
      const answer = item as { question_id?: unknown; answer_text?: unknown };
      if (typeof answer.question_id !== "string" || typeof answer.answer_text !== "string") continue;
      const target = byId.get(answer.question_id);
      if (!target || seen.has(answer.question_id)) continue;
      seen.add(answer.question_id);
      const text = redactPiiString(answer.answer_text.trim()).slice(0, 240);
      if (!text) continue;
      target.answer_count += 1;
      if (target.examples.length < 3 && !target.examples.includes(text)) target.examples.push(text);
    }
  }
  return [...byId.values()];
}

/**
 * Generate a cryptographically secure, URL-friendly survey token (10 chars).
 */
export function generateSurveyToken(): string {
  return crypto.randomBytes(8).toString("base64url").slice(0, 10);
}

/**
 * Compute the commitment ladder rung (1-5) based on the evidence provided
 * in the survey response.
 *
 * Rung 1: Opinion ("Nice idea", low effort)
 * Rung 2: Stated Intent ("I would use it", answered questions)
 * Rung 3: Time Given (spent >= 45s, detailed answers > 80 chars total)
 * Rung 4: Contact Shared (provided valid email/phone for follow-up or beta access)
 * Rung 5: Hard Commitment (financial commitment, deposit, or explicit pilot agreement)
 */
export function computeResponseRung(
  answers: SurveyResponseItem[],
  contact?: string | null,
  timeSpentSeconds = 0
): number {
  const list = Array.isArray(answers) ? answers : [];
  const contactClean = String(contact ?? "").trim();
  const hasValidContact =
    contactClean.length >= 5 &&
    (contactClean.includes("@") || /^\+?\d{8,15}$/.test(contactClean.replace(/[\s-]/g, "")));

  const totalAnswerLength = list.reduce((acc, a: unknown) => acc + String((a as { answer_text?: unknown } | null)?.answer_text ?? "").length, 0);
  const combinedAnswers = list.map((a: unknown) => String((a as { answer_text?: unknown } | null)?.answer_text ?? "").toLowerCase()).join(" ");

  // Check for Rung 5 commitment signals (willing to pay money, signed up for paid pilot)
  const rung5Keywords = [
    "willing to pay",
    "ready to buy",
    "deposit",
    "preorder",
    "مستعد أدفع",
    "جاهز للشراء",
    "عايز أشترك بفلوس",
    "دفعت",
    "حجز مسبق",
  ];
  const hasRung5Signal = rung5Keywords.some((kw) => combinedAnswers.includes(kw));

  if (hasValidContact && hasRung5Signal) {
    return 5;
  }

  if (hasValidContact) {
    return 4;
  }

  if (timeSpentSeconds >= 45 && totalAnswerLength >= 80) {
    return 3;
  }

  if (totalAnswerLength >= 25) {
    return 2;
  }

  return 1;
}

/**
 * Build social & direct share links for the survey.
 */
export function buildSurveyShareLinks(baseUrl: string, token: string, title: string, locale: "ar" | "en" = "ar") {
  const publicUrl = `${baseUrl}/${locale}/s/${token}`;

  const arMessage = `مرحباً! نود معرفة رأيك وتجربتك في دقيقة واحدة حول: "${title}" عبر هذا الاستبيان السريع: ${publicUrl}`;
  const enMessage = `Hi! We'd love your 1-minute feedback on "${title}": ${publicUrl}`;

  const message = locale === "ar" ? arMessage : enMessage;

  return {
    publicUrl,
    whatsappUrl: `https://wa.me/?text=${encodeURIComponent(message)}`,
    telegramUrl: `https://t.me/share/url?url=${encodeURIComponent(publicUrl)}&text=${encodeURIComponent(title)}`,
    linkedinUrl: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(publicUrl)}`,
  };
}
