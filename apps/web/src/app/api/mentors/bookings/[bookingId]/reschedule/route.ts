import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { mentorRpcError, rescheduleMentorBookingSchema } from "@/lib/mentors/contracts";
import { publicError } from "@/lib/mentors/queries";

type Context = { params: Promise<{ bookingId: string }> };

export async function POST(request: Request, context: Context) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { bookingId } = await context.params;
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json(publicError(400, "INVALID_JSON", "The request body must be valid JSON"), { status: 400 }); }
  const parsed = rescheduleMentorBookingSchema.safeParse(body);
  if (!parsed.success || parsed.data.booking_id !== bookingId) return NextResponse.json(publicError(400, "INVALID_RESCHEDULE", "Review the original booking and replacement time"), { status: 400 });
  const input = parsed.data;
  const { data, error } = await client.rpc("reschedule_mentor_booking", {
    p_booking_id: input.booking_id,
    p_new_slot_id: input.slot_id,
    p_expected_slot_revision: input.expected_slot_revision,
    p_expected_offer_revision: input.expected_offer_revision,
    p_expected_price_minor: input.expected_price_minor,
    p_request_id: input.request_id,
  });
  if (error) {
    const mapped = mentorRpcError(error);
    return NextResponse.json(publicError(mapped.status, mapped.code, mapped.message), { status: mapped.status });
  }
  return NextResponse.json({ booking: data });
}
