import { describe, expect, it } from "vitest";
import {
  normalizeClarificationAnswers,
  normalizeClarificationQuestions,
} from "@/lib/assistant/clarification";

describe("clarification input boundaries", () => {
  it("drops non-string, blank, and excess answers and caps each answer", () => {
    const answers = normalizeClarificationAnswers([
      "  المشكلة هي تأخر التوصيل  ",
      42,
      "  ",
      "B2B",
      "Riyadh",
      "500 SAR",
      "extra",
      "x".repeat(1200),
    ]);

    expect(answers).toEqual([
      "المشكلة هي تأخر التوصيل",
      "B2B",
      "Riyadh",
      "500 SAR",
      "extra",
    ]);
    expect(answers).toHaveLength(5);
    expect(normalizeClarificationAnswers(["x".repeat(1200)])[0]).toHaveLength(1000);
  });

  it("accepts only five bounded, non-empty questions", () => {
    const questions = normalizeClarificationQuestions([
      "  من هو أول عميل؟ ",
      null,
      "",
      "ما المشكلة؟",
      "ما الذي يميز الحل؟",
      "ما نطاق النسخة الأولى؟",
      "كيف ستقيس النجاح؟",
      "سؤال زائد",
    ]);

    expect(questions).toEqual([
      "من هو أول عميل؟",
      "ما المشكلة؟",
      "ما الذي يميز الحل؟",
      "ما نطاق النسخة الأولى؟",
      "كيف ستقيس النجاح؟",
    ]);
    expect(normalizeClarificationQuestions(["q".repeat(700)])[0]).toHaveLength(500);
  });

  it("treats malformed values as empty lists", () => {
    expect(normalizeClarificationAnswers({ answer: "no" })).toEqual([]);
    expect(normalizeClarificationQuestions("not an array")).toEqual([]);
  });
});
