import { sanitizeForPrompt } from "../../../../packages/tools/tool-guard";
import type { QuestionValidationResult } from "../../../../packages/tools/hr-interview";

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

  const leadingPatterns = language === "arabic" ? LEADING_PATTERNS_AR : LEADING_PATTERNS_EN;
  for (const pattern of leadingPatterns) {
    if (pattern.test(sanitized)) {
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

  const hypotheticalPatterns =
    language === "arabic" ? HYPOTHETICAL_PATTERNS_AR : HYPOTHETICAL_PATTERNS_EN;
  for (const pattern of hypotheticalPatterns) {
    if (pattern.test(sanitized)) {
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

  return { question: sanitized, status: "approved" };
}
