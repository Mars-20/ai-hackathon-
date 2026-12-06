import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { publicError } from "@/lib/mentors/queries";

type Context = { params: Promise<{ bookingId: string }> };

export async function GET(_request: Request, context: Context) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { bookingId } = await context.params;
  const { data, error } = await client.from("mentor_bookings")
    .select("id,mentor_id,offering_id,slot_id,price_minor,currency,duration_minutes,start_at,end_at,status")
    .eq("id", bookingId).eq("user_id", user.id).maybeSingle();
  if (error) return NextResponse.json(publicError(500, "BOOKING_UNAVAILABLE", "The booking is temporarily unavailable"), { status: 500 });
  if (!data) return NextResponse.json(publicError(404, "BOOKING_NOT_FOUND", "The booking was not found"), { status: 404 });
  return NextResponse.json({ booking: data });
}
