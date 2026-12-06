import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { MENTOR_PUBLIC_SELECT, escapeIlike, publicError, safeMentor } from "@/lib/mentors/queries";
import { mentorSearchSchema } from "@/lib/mentors/contracts";

export async function GET(request: Request) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });

  const url = new URL(request.url);
  const parsed = mentorSearchSchema.safeParse(Object.fromEntries(url.searchParams.entries()));
  if (!parsed.success) return NextResponse.json(publicError(400, "INVALID_QUERY", "Check the selected filters"), { status: 400 });
  const filters = parsed.data;
  const from = (filters.page - 1) * filters.limit;
  const to = from + filters.limit - 1;
  let query = client.from("mentor_profiles").select(MENTOR_PUBLIC_SELECT, { count: "exact" })
    .eq("status", "published").eq("mentor_offerings.is_active", true).order("display_name", { ascending: true });
  if (filters.q) query = query.ilike("display_name", `%${escapeIlike(filters.q)}%`);
  if (filters.category_id) query = query.eq("mentor_offerings.category_id", filters.category_id);
  if (filters.specialty_id) query = query.eq("mentor_offerings.specialty_id", filters.specialty_id);
  if (filters.modality) query = query.eq("mentor_offerings.modality", filters.modality);
  if (filters.currency) query = query.eq("mentor_offerings.currency", filters.currency);
  if (filters.min_price_minor !== undefined) query = query.gte("mentor_offerings.price_minor", filters.min_price_minor);
  if (filters.max_price_minor !== undefined) query = query.lte("mentor_offerings.price_minor", filters.max_price_minor);
  const { data, error, count } = await query.range(from, to);
  if (error) return NextResponse.json(publicError(500, "DIRECTORY_UNAVAILABLE", "The mentor directory is temporarily unavailable"), { status: 500 });
  const mentors = (Array.isArray(data) ? data : []).map(safeMentor).filter(Boolean);
  return NextResponse.json({ mentors, page: filters.page, limit: filters.limit, total: count ?? mentors.length });
}
