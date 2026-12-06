import { describe, expect, it } from "vitest";
import { mentorBookingSchema, mentorSearchSchema, rescheduleMentorBookingSchema } from "@/lib/mentors/contracts";

describe("mentor request contracts", () => {
  it("trims and bounds directory search and requires currency for amount filters", () => {
    expect(mentorSearchSchema.parse({ q: "  finance  ", page: "2", limit: "12" })).toMatchObject({ q: "finance", page: 2, limit: 12 });
    expect(mentorSearchSchema.safeParse({ min_price_minor: "100" }).success).toBe(false);
    expect(mentorSearchSchema.safeParse({ q: "x".repeat(121) }).success).toBe(false);
  });

  it("requires stable UUIDs and nonnegative expected booking terms", () => {
    expect(mentorBookingSchema.safeParse({ slot_id: "bad", expected_slot_revision: 1, expected_offer_revision: 1, expected_price_minor: 0, request_id: "bad" }).success).toBe(false);
    expect(mentorBookingSchema.safeParse({ slot_id: "11111111-1111-4111-8111-111111111111", expected_slot_revision: 1, expected_offer_revision: 1, expected_price_minor: -1, request_id: "11111111-1111-4111-8111-111111111112" }).success).toBe(false);
  });

  it("requires a source booking id on reschedule intents", () => {
    expect(rescheduleMentorBookingSchema.safeParse({ slot_id: "11111111-1111-4111-8111-111111111111", expected_slot_revision: 1, expected_offer_revision: 1, expected_price_minor: 100, request_id: "11111111-1111-4111-8111-111111111112" }).success).toBe(false);
  });
});
