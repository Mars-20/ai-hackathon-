const MAX_CLARIFICATION_ITEMS = 5;
const MAX_CLARIFICATION_ANSWER_CHARS = 1000;
const MAX_CLARIFICATION_QUESTION_CHARS = 500;

export function normalizeClarificationAnswers(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((answer): answer is string => typeof answer === "string")
    .map((answer) => answer.trim().slice(0, MAX_CLARIFICATION_ANSWER_CHARS))
    .filter(Boolean)
    .slice(0, MAX_CLARIFICATION_ITEMS);
}

export function normalizeClarificationQuestions(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((question): question is string => typeof question === "string")
    .map((question) => question.trim().slice(0, MAX_CLARIFICATION_QUESTION_CHARS))
    .filter(Boolean)
    .slice(0, MAX_CLARIFICATION_ITEMS);
}
