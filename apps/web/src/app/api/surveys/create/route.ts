import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { generateSurveyToken, buildSurveyShareLinks, type SurveyQuestion } from "@/lib/surveys";
import { resolveLocale } from "@/lib/reports-csv";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const { startup_id, experiment_id, title, description, questions } = body;

    if (!startup_id || !title || !Array.isArray(questions) || questions.length === 0) {
      return NextResponse.json(
        { error: "startup_id, title, and non-empty questions array are required" },
        { status: 400 }
      );
    }

    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Use service role client to ensure reliable insertion across workspace scopes
    const admin = createServiceRoleClient();

    // Fetch startup to retrieve workspace_id and verify ownership
    const { data: startup, error: startupErr } = await admin
      .from("startups")
      .select("id, workspace_id, owner_id, name")
      .eq("id", startup_id)
      .maybeSingle();

    if (startupErr || !startup) {
      return NextResponse.json({ error: "Startup not found" }, { status: 404 });
    }

    const s = startup as unknown as { owner_id: string | null; workspace_id: string | null };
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

    const token = generateSurveyToken();

    const formattedQuestions: SurveyQuestion[] = questions.map((q: unknown, idx: number) => {
      const obj = (typeof q === "object" && q !== null ? q : {}) as Partial<SurveyQuestion> & { text?: unknown; type?: unknown };
      return {
        id: obj.id || `q_${idx + 1}`,
        text: typeof q === "string" ? q : typeof obj.text === "string" ? obj.text : "",
        type: typeof obj.type === "string" ? obj.type : "open_ended",
        is_leading: Boolean(obj.is_leading),
        warning: obj.warning || undefined,
        assumption_id: obj.assumption_id || undefined,
      };
    });

    const { data: survey, error: insertErr } = await admin
      .from("surveys")
      .insert({
        startup_id,
        workspace_id: startup.workspace_id,
        experiment_id: experiment_id || null,
        token,
        title,
        description: description || null,
        questions: formattedQuestions,
        status: "active",
        response_count: 0,
      })
      .select()
      .single();

    if (insertErr) {
      return NextResponse.json({ error: insertErr.message }, { status: 500 });
    }

    const origin = request.nextUrl.origin;
    // Share links follow the founder's UI locale (NEXT_LOCALE cookie >
    // Accept-Language) instead of a hardcoded "ar".
    const founderLocale = resolveLocale(request);
    const shareLinks = buildSurveyShareLinks(origin, token, title, founderLocale);

    return NextResponse.json({
      survey,
      token,
      share_links: shareLinks,
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
