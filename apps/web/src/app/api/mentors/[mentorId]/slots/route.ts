import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { publicError, safeSlot } from "@/lib/mentors/queries";

type Context = { params: Promise<{ mentorId: string }> };

export async function GET(request: Request, context: Context) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { mentorId } = await context.params;
  const url = new URL(request.url);
  const offeringId = url.searchParams.get("offering_id");
  let query = client.from("mentor_availability_slots")
    .select("id,mentor_id,offering_id,start_at,end_at,timezone,revision")
    .eq("mentor_id", mentorId).eq("status", "open")
    .gte("start_at", new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString())
    .lte("start_at", new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString())
    .order("start_at", { ascending: true });
  if (offeringId) query = query.eq("offering_id", offeringId);
  const { data, error } = await query;
  if (error) return NextResponse.json(publicError(500, "AVAILABILITY_UNAVAILABLE", "Availability is temporarily unavailable"), { status: 500 });
  return NextResponse.json({ slots: (Array.isArray(data) ? data : []).map(safeSlot).filter(Boolean) });
}
