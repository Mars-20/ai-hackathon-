import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { publicError } from "@/lib/mentors/queries";

type Context = { params: Promise<{ bookingId: string }> };

export async function GET(_request: Request, context: Context) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { bookingId } = await context.params;
  const { data, error } = await client.rpc("get_mentor_booking_details", { p_booking_id: bookingId });
  if (error) return NextResponse.json(publicError(500, "MEETING_DETAILS_UNAVAILABLE", "Meeting details are temporarily unavailable"), { status: 500 });
  const details = Array.isArray(data) ? data[0] : data;
  if (!details) return NextResponse.json(publicError(404, "MEETING_DETAILS_NOT_READY", "Meeting details are not available for this booking"), { status: 404 });
  return NextResponse.json({ details });
}
