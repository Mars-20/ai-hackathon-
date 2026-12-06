import { z } from "zod";

const uuid = z.string().uuid();
const integer = z.coerce.number().int().safe();

export const mentorSearchSchema = z
  .object({
    q: z.string().trim().max(120).optional(),
    category_id: uuid.optional(),
    specialty_id: uuid.optional(),
    modality: z.enum(["platform_coordinated", "mentor_external"]).optional(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
    min_price_minor: integer.nonnegative().optional(),
    max_price_minor: integer.nonnegative().optional(),
    page: z.coerce.number().int().min(1).default(1),
    limit: z.coerce.number().int().min(1).max(50).default(20),
  })
  .superRefine((value, context) => {
    if (
      (value.min_price_minor !== undefined || value.max_price_minor !== undefined) &&
      !value.currency
    ) {
      context.addIssue({
        code: "custom",
        path: ["currency"],
        message: "Currency is required for price filters",
      });
    }
    if (
      value.min_price_minor !== undefined &&
      value.max_price_minor !== undefined &&
      value.min_price_minor > value.max_price_minor
    ) {
      context.addIssue({
        code: "custom",
        path: ["max_price_minor"],
        message: "Maximum price must not be below minimum price",
      });
    }
  });

export const mentorBookingSchema = z.object({
  slot_id: uuid,
  expected_slot_revision: z.number().int().positive(),
  expected_offer_revision: z.number().int().positive(),
  expected_price_minor: z.number().int().nonnegative().safe(),
  request_id: uuid,
});

export const rescheduleMentorBookingSchema = mentorBookingSchema.extend({
  booking_id: uuid,
});
export const requestIdSchema = z.object({ request_id: uuid });

export type MentorSearch = z.infer<typeof mentorSearchSchema>;
export type MentorBookingInput = z.infer<typeof mentorBookingSchema>;
export type RescheduleMentorBookingInput = z.infer<
  typeof rescheduleMentorBookingSchema
>;

export function mentorRpcError(error: unknown): {
  status: number;
  code: string;
  message: string;
} {
  const message =
    typeof error === "object" && error !== null && "message" in error
      ? String((error as { message: unknown }).message)
      : "REQUEST_FAILED";
  const code = message.split(/[;\s]/, 1)[0] || "REQUEST_FAILED";
  const conflicts = new Set([
    "SLOT_UNAVAILABLE",
    "OFFER_CHANGED",
    "OFFER_UNAVAILABLE",
    "MENTOR_UNAVAILABLE",
    "BOOKING_WINDOW",
    "SLOT_CONFLICT",
    "CANCELLATION_CUTOFF",
    "BOOKING_NOT_ACTIVE",
    "RESCHEDULE_CUTOFF",
    "SOURCE_SLOT_TARGET",
    "SAME_MENTOR_REQUIRED",
    "OFFER_OR_SLOT_CHANGED",
  ]);
  const missing = new Set(["SLOT_NOT_FOUND", "BOOKING_NOT_FOUND", "OFFER_NOT_FOUND"]);
  if (message.includes("AUTH_REQUIRED")) {
    return { status: 401, code: "UNAUTHORIZED", message: "Authentication required" };
  }
  if (message.includes("PLATFORM_ADMIN_REQUIRED")) {
    return { status: 403, code: "FORBIDDEN", message: "Platform administrator access required" };
  }
  if (message.includes("IDEMPOTENCY_KEY_REUSED")) {
    return { status: 409, code: "IDEMPOTENCY_KEY_REUSED", message: "This request key was already used for different booking details" };
  }
  if (conflicts.has(code)) {
    return { status: 409, code, message: "The booking could not be completed with the current availability or terms" };
  }
  if (missing.has(code)) {
    return { status: 404, code, message: "The requested booking resource was not found" };
  }
  if (["22023", "REQUEST_ID_REQUIRED"].includes(code)) {
    return { status: 400, code: "INVALID_REQUEST", message: "The request could not be processed" };
  }
  return { status: 500, code: "REQUEST_FAILED", message: "The request could not be completed" };
}
