import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { MENTOR_PUBLIC_SELECT, publicError, safeMentor } from "@/lib/mentors/queries";

type Context = { params: Promise<{ mentorId: string }> };

export async function GET(_request: Request, context: Context) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { mentorId } = await context.params;
  const { data, error } = await client.from("mentor_profiles").select(MENTOR_PUBLIC_SELECT)
    .eq("id", mentorId).eq("status", "published").eq("mentor_offerings.is_active", true).maybeSingle();
  if (error) return NextResponse.json(publicError(500, "MENTOR_UNAVAILABLE", "The mentor profile is temporarily unavailable"), { status: 500 });
  const mentor = safeMentor(data);
  if (!mentor) return NextResponse.json(publicError(404, "MENTOR_NOT_FOUND", "This mentor is not available"), { status: 404 });
  return NextResponse.json({ mentor });
}
