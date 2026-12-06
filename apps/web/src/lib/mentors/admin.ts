import "server-only";
import { z } from "zod";
import { requireAdminFromSupabase, toEnvelope } from "@/lib/admin";
import { getRequestServiceClient, getRequestUserClient } from "@/lib/supabase/server";
import { resolveMentorLocalTime } from "@/lib/mentors/time";

export class MentorAdminError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "MentorAdminError";
    this.status = status;
    this.code = code;
  }
}

export async function requirePlatformAdmin() {
  const admin = await requireAdminFromSupabase();
  if (admin.tier !== "platform") {
    throw new MentorAdminError(403, "PLATFORM_ADMIN_REQUIRED", "Platform administrator access required");
  }
  return {
    admin,
    userClient: await getRequestUserClient(),
    service: await getRequestServiceClient(),
  };
}

export function mentorAdminErrorResponse(error: unknown) {
  if (error instanceof MentorAdminError) {
    return { status: error.status, body: { error: error.message, code: error.code } };
  }
  const envelope = toEnvelope(error);
  return envelope;
}

const slug = z.string().trim().min(2).max(100).regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const uuid = z.string().uuid();
const timezone = z.string().min(1).max(80).refine((value) => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Use a valid IANA timezone");

const payloadSchemas: Record<string, z.ZodType> = {
  upsert_mentor: z.object({ id: uuid.optional(), slug, display_name: z.string().trim().min(2).max(120), bio: z.string().max(5000).optional(), timezone, status: z.enum(["draft", "published", "archived"]).optional() }),
  archive_mentor: z.object({ mentor_id: uuid }),
  upsert_contact: z.object({ mentor_id: uuid, email: z.string().email().max(320).nullable().optional(), phone: z.string().max(40).nullable().optional(), preferred_contact: z.string().max(500).nullable().optional(), photo_path: z.string().max(500).nullable().optional() }),
  upsert_category: z.object({ id: uuid.optional(), slug, name_en: z.string().trim().min(2).max(120), name_ar: z.string().trim().min(2).max(120), sort_order: z.number().int().optional() }),
  archive_category: z.object({ category_id: uuid }),
  upsert_specialty: z.object({ id: uuid.optional(), category_id: uuid, slug, name_en: z.string().trim().min(2).max(120), name_ar: z.string().trim().min(2).max(120), sort_order: z.number().int().optional() }),
  archive_specialty: z.object({ specialty_id: uuid }),
  upsert_offering: z.object({ mentor_id: uuid, category_id: uuid, specialty_id: uuid, title_en: z.string().trim().min(2).max(160), title_ar: z.string().trim().min(2).max(160), description_en: z.string().max(5000).optional(), description_ar: z.string().max(5000).optional(), duration_minutes: z.number().int().min(15).max(240), price_minor: z.number().int().nonnegative().safe(), currency: z.string().regex(/^[A-Z]{3}$/), modality: z.enum(["platform_coordinated", "mentor_external"]), revision: z.number().int().positive().optional(), is_active: z.boolean().optional() }),
  archive_offering: z.object({ offering_id: uuid }),
  create_slot: z.object({ offering_id: uuid, local_start: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?$/), timezone, utc_offset_minutes: z.number().int().min(-840).max(840).optional() }),
  block_slot: z.object({ slot_id: uuid }),
  reopen_slot: z.object({ slot_id: uuid }),
  set_meeting_details: z.object({ booking_id: uuid, url: z.string().url().startsWith("https://").optional(), instructions: z.string().trim().min(1).max(5000).optional() }).refine((value) => value.url || value.instructions, "Meeting details are required"),
  clear_meeting_details: z.object({ booking_id: uuid }),
  confirm_revocation: z.object({ task_id: uuid }),
  set_followup: z.object({ booking_id: uuid, status: z.enum(["contacted", "closed"]) }),
  cancel_booking: z.object({ booking_id: uuid }),
  complete_booking: z.object({ booking_id: uuid }),
  no_show: z.object({ booking_id: uuid }),
};

export const mentorAdminActionSchema = z.object({
  action: z.string(),
  payload: z.record(z.string(), z.unknown()),
  reason: z.string().trim().max(500).optional(),
}).superRefine((input, context) => {
  const schema = payloadSchemas[input.action];
  if (!schema) {
    context.addIssue({ code: "custom", path: ["action"], message: "Unsupported action" });
    return;
  }
  const parsed = schema.safeParse(input.payload);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) context.addIssue({ ...issue, path: ["payload", ...issue.path] });
  }
  if (input.action === "cancel_booking" && !input.reason) {
    context.addIssue({ code: "custom", path: ["reason"], message: "Cancellation reason is required" });
  }
  if (input.action === "set_meeting_details" && input.payload.url) {
    const url = String(input.payload.url);
    if (/@|[?&](email|attendee|participant)=/i.test(url)) {
      context.addIssue({ code: "custom", path: ["payload", "url"], message: "Meeting links must not identify an attendee" });
    }
  }
});

export function parseMentorAdminAction(value: unknown) {
  const parsed = mentorAdminActionSchema.safeParse(value);
  if (!parsed.success) return parsed;
  const payload = payloadSchemas[parsed.data.action]!.parse(parsed.data.payload);
  return { success: true as const, data: { ...parsed.data, payload } };
}

export function normalizeMentorAdminPayload(action: string, value: unknown) {
  const payload = payloadSchemas[action]!.parse(value) as Record<string, unknown>;
  if (action !== "create_slot") return payload;
  const resolved = resolveMentorLocalTime(String(payload.local_start), String(payload.timezone), payload.utc_offset_minutes as number | undefined);
  const normalized: Record<string, unknown> = { ...payload, start_at: resolved.startAt };
  delete normalized.local_start;
  delete normalized.utc_offset_minutes;
  return normalized;
}

export function mapMentorAdminRpcError(error: unknown) {
  const message = typeof error === "object" && error !== null && "message" in error
    ? String((error as { message: unknown }).message)
    : "ADMIN_ACTION_FAILED";
  const token = message.split(/[;\s]/, 1)[0] || "ADMIN_ACTION_FAILED";
  const forbidden = token === "PLATFORM_ADMIN_REQUIRED";
  const notFound = token.endsWith("_NOT_FOUND");
  const conflicts = ["CANCEL_UPCOMING_BOOKINGS_FIRST", "REVOCATIONS_PENDING", "SLOT_HAS_CONFIRMED_BOOKING", "SLOT_CANNOT_REOPEN", "SLOT_CONFLICT", "OFFERING_IMMUTABLE_CREATE_NEW_REVISION", "SESSION_NOT_FINISHED", "BOOKING_NOT_ACTIVE"];
  const invalid = ["REASON_REQUIRED", "MEETING_URL_MUST_BE_NON_IDENTIFYING_HTTPS", "MEETING_DETAILS_REQUIRED", "ADMIN_ACTION_NOT_ALLOWED"];
  const status = forbidden ? 403 : notFound ? 404 : conflicts.includes(token) ? 409 : invalid.includes(token) ? 400 : 500;
  const safeMessage = forbidden ? "Platform administrator access required" : notFound ? "The requested record was not found" : status === 409 ? "The requested change conflicts with current bookings or coordination tasks" : status === 400 ? "Review the requested changes" : "The operation could not be completed";
  return { status, code: forbidden ? "FORBIDDEN" : token, message: safeMessage };
}
