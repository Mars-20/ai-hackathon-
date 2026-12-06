import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { mentorBookingSchema } from "@/lib/mentors/contracts";
import { mentorRpcError } from "@/lib/mentors/contracts";
import { publicError } from "@/lib/mentors/queries";

export async function GET(request: Request) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const url = new URL(request.url);
  const status = url.searchParams.get("status");
  let query = client.from("mentor_bookings")
    .select("id,mentor_id,offering_id,slot_id,price_minor,currency,duration_minutes,start_at,end_at,status")
    .eq("user_id", user.id).order("start_at", { ascending: false });
  if (status && ["confirmed", "cancelled_by_user", "cancelled_by_admin", "completed", "no_show"].includes(status)) {
    query = query.eq("status", status);
  }
  const { data, error } = await query;
  if (error) return NextResponse.json(publicError(500, "BOOKINGS_UNAVAILABLE", "Your bookings are temporarily unavailable"), { status: 500 });
  return NextResponse.json({ bookings: Array.isArray(data) ? data : [] });
}

export async function POST(request: Request) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  let body: unknown;
  try { body = await request.json(); } catch { return NextResponse.json(publicError(400, "INVALID_JSON", "The request body must be valid JSON"), { status: 400 }); }
  const parsed = mentorBookingSchema.safeParse(body);
  if (!parsed.success) return NextResponse.json(publicError(400, "INVALID_BOOKING", "Review the selected time and offer terms"), { status: 400 });
  const input = parsed.data;
  const { data, error } = await client.rpc("book_mentor_slot", {
    p_slot_id: input.slot_id,
    p_expected_slot_revision: input.expected_slot_revision,
    p_expected_offer_revision: input.expected_offer_revision,
    p_expected_price_minor: input.expected_price_minor,
    p_request_id: input.request_id,
  });
  if (error) {
    const mapped = mentorRpcError(error);
    return NextResponse.json(publicError(mapped.status, mapped.code, mapped.message), { status: mapped.status });
  }
  return NextResponse.json({ booking: data }, { status: 201 });
}
