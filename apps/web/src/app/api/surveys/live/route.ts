import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { analyzeSurveyResponses, buildSurveyShareLinks, type SurveyQuestion } from "@/lib/surveys";
import { resolveLocale } from "@/lib/reports-csv";

export async function GET(request: NextRequest) {
  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const startupId = request.nextUrl.searchParams.get("startup_id");
    if (!startupId) {
      return NextResponse.json({ error: "startup_id query param is required" }, { status: 400 });
    }

    const admin = createServiceRoleClient();

    const { data: startup } = await admin
      .from("startups")
      .select("id, owner_id, workspace_id")
      .eq("id", startupId)
      .maybeSingle();

    const s = startup as unknown as { owner_id: string | null; workspace_id: string | null } | null;
    if (!s) {
      return NextResponse.json({ error: "Startup not found" }, { status: 404 });
    }
    if (s.owner_id !== user.id) {
      if (!s.workspace_id) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
      const { data: membership } = await admin
        .from("workspace_members")
        .select("id")
        .eq("workspace_id", s.workspace_id)
        .eq("user_id", user.id)
        .maybeSingle();
      if (!membership) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 });
      }
    }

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

    // Only survey answers are read; contact details never leave this endpoint.
    const { data: responses, error: responsesError } = await admin
      .from("survey_responses")
      .select("id, computed_rung, created_at, answers")
      .eq("survey_id", (survey as { id: string }).id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (responsesError) return NextResponse.json({ error: responsesError.message }, { status: 500 });

    const breakdown: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    (responses || []).forEach((r: { computed_rung?: number | null }) => {
      const rung = r.computed_rung || 1;
      breakdown[rung] = (breakdown[rung] || 0) + 1;
    });

    const origin = request.nextUrl.origin;
    const typed = survey as unknown as { token: string; title: string; response_count: number | null };
    // Share links follow the founder's UI locale (cookie > Accept-Language)
    const founderLocale = resolveLocale(request);
    const shareLinks = buildSurveyShareLinks(origin, typed.token, typed.title, founderLocale);

    return NextResponse.json({
      has_survey: true,
      survey: {
        ...(survey as Record<string, unknown>),
        share_links: shareLinks,
      },
      total_responses: typed.response_count ?? (responses?.length || 0),
      breakdown,
      analysis: analyzeSurveyResponses(
        Array.isArray((survey as { questions?: unknown }).questions)
          ? (survey as { questions: SurveyQuestion[] }).questions : [],
        (responses || []) as Array<{ answers?: unknown }>,
      ),
      analyzed_responses: responses?.length ?? 0,
      recent: ((responses || []) as { id: string; computed_rung: number; created_at: string }[]).slice(0, 5).map((r) => ({
        id: r.id,
        computed_rung: r.computed_rung,
        created_at: r.created_at,
      })),
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
