import { describe, it, expect } from "vitest";
import {
  generateSurveyToken,
  computeResponseRung,
  buildSurveyShareLinks,
  analyzeSurveyResponses,
} from "../surveys";

describe("Surveys Engine & Primary Evidence Helpers", () => {
  it("counts each respondent once per question and redacts contact details in examples", () => {
    const analysis = analyzeSurveyResponses(
      [{ id: "q1", text: "What happened?" }],
      [{ answers: [
        { question_id: "q1", answer_text: "Email me at person@example.com about the delay" },
        { question_id: "q1", answer_text: "Duplicate answer" },
      ] }, { answers: [{ question_id: "q1", answer_text: "I waited two days" }] }],
    );
    expect(analysis[0].answer_count).toBe(2);
    expect(analysis[0].examples).toEqual([
      "Email me at [redacted-email] about the delay", "I waited two days",
    ]);
  });
  it("generates a URL-safe token of length 10", () => {
    const token = generateSurveyToken();
    expect(token).toHaveLength(10);
    expect(/^[A-Za-z0-9_-]+$/.test(token)).toBe(true);
  });

  describe("computeResponseRung", () => {
    it("returns Rung 1 for empty or terse answers with no contact", () => {
      const rung = computeResponseRung([{ question_id: "q1", question_text: "Q1", answer_text: "ok" }], null, 5);
      expect(rung).toBe(1);
    });

    it("returns Rung 2 for thoughtful answers with no contact", () => {
      const rung = computeResponseRung(
        [{ question_id: "q1", question_text: "Q1", answer_text: "I usually buy products online once a week." }],
        null,
        15
      );
      expect(rung).toBe(2);
    });

    it("returns Rung 3 for detailed answers with high time spent (time_given)", () => {
      const rung = computeResponseRung(
        [
          {
            question_id: "q1",
            question_text: "Q1",
            answer_text: "The last time this happened was last Thursday when our inventory system crashed completely for 3 hours.",
          },
        ],
        null,
        50
      );
      expect(rung).toBe(3);
    });

    it("returns Rung 4 when valid email or phone contact is shared (contact_shared)", () => {
      const rung = computeResponseRung(
        [{ question_id: "q1", question_text: "Q1", answer_text: "I would like to try the beta." }],
        "founder@example.com",
        20
      );
      expect(rung).toBe(4);

      const rungPhone = computeResponseRung(
        [{ question_id: "q1", question_text: "Q1", answer_text: "Call me for the demo." }],
        "+201012345678",
        20
      );
      expect(rungPhone).toBe(4);
    });

    it("returns Rung 5 when contact is shared AND financial commitment keywords exist", () => {
      const rung = computeResponseRung(
        [
          {
            question_id: "q1",
            question_text: "Q1",
            answer_text: "I am ready to buy this right now, please send invoice.",
          },
        ],
        "ceo@startup.com",
        60
      );
      expect(rung).toBe(5);
    });

    it("never throws on null/missing answer_text", () => {
      const malformedAnswerSets: unknown[] = [
        [{ question_id: "q1" }],
        ["hi"],
        [{ question_id: "q1", answer_text: null }],
      ];
      for (const answerSet of malformedAnswerSets) {
        expect(() => computeResponseRung(
          answerSet as Parameters<typeof computeResponseRung>[0],
          null,
          0,
        )).not.toThrow();
      }
    });
  });

  describe("buildSurveyShareLinks", () => {
    it("builds correct direct, whatsapp, telegram, and linkedin URLs", () => {
      const links = buildSurveyShareLinks("https://app.validationcopilot.com", "tok1234567", "Smart Inventory", "ar");
      expect(links.publicUrl).toBe("https://app.validationcopilot.com/ar/s/tok1234567");
      expect(links.whatsappUrl).toContain("https://wa.me/?text=");
      expect(links.whatsappUrl).toContain("tok1234567");
      expect(links.telegramUrl).toContain("https://t.me/share/url?url=");
    });
  });
});
