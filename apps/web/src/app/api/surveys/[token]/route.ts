import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    if (!token) {
      return NextResponse.json({ error: "Token is required" }, { status: 400 });
    }

    const admin = createServiceRoleClient();

    const { data: survey, error } = await admin
      .from("surveys")
      .select("id, token, title, description, questions, status, created_at, startup_id")
      .eq("token", token)
      .maybeSingle();

    if (error || !survey) {
      return NextResponse.json({ error: "Survey not found" }, { status: 404 });
    }

    if (survey.status !== "active") {
      return NextResponse.json({ error: "Survey is closed" }, { status: 410 });
    }

    // Optionally fetch startup context for friendly branding
    const { data: startup } = await admin
      .from("startups")
      .select("name, domain")
      .eq("id", survey.startup_id)
      .maybeSingle();

    return NextResponse.json({
      survey: {
        id: survey.id,
        token: survey.token,
        title: survey.title,
        description: survey.description,
        questions: survey.questions,
        created_at: survey.created_at,
        startup_name: startup?.name || "Startup Project",
        startup_domain: startup?.domain || "General",
      },
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
