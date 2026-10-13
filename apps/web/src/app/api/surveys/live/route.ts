import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { buildSurveyShareLinks } from "@/lib/surveys";

export async function GET(request: NextRequest) {
  try {
    const startupId = request.nextUrl.searchParams.get("startup_id");
    if (!startupId) {
      return NextResponse.json({ error: "startup_id query param is required" }, { status: 400 });
    }

    const admin = createServiceRoleClient();

    // Fetch the latest survey for this startup
    const { data: survey, error } = await admin
      .from("surveys")
      .select("id, token, title, description, questions, status, response_count, created_at")
      .eq("startup_id", startupId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    if (!survey) {
      return NextResponse.json({ has_survey: false });
    }

    // Fetch responses breakdown
    const { data: responses } = await admin
      .from("survey_responses")
      .select("id, computed_rung, respondent_contact, respondent_name, answers, created_at")
      .eq("survey_id", survey.id)
      .order("created_at", { ascending: false })
      .limit(50);

    const breakdown: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    (responses || []).forEach((r: any) => {
      const rung = r.computed_rung || 1;
      breakdown[rung] = (breakdown[rung] || 0) + 1;
    });

    const origin = request.nextUrl.origin;
    const shareLinks = buildSurveyShareLinks(origin, survey.token, survey.title, "ar");

    return NextResponse.json({
      has_survey: true,
      survey: {
        ...survey,
        share_links: shareLinks,
      },
      total_responses: responses?.length || 0,
      breakdown,
      recent: (responses || []).slice(0, 5),
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
