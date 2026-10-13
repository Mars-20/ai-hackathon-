import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { computeResponseRung, type SurveyResponseItem } from "@/lib/surveys";
import type { EvidenceStrength } from "@/lib/types";

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  try {
    const { token } = await params;
    const body = await request.json();
    const { answers, respondent_name, respondent_contact, time_spent_seconds, session_id } = body;

    if (!Array.isArray(answers) || answers.length === 0) {
      return NextResponse.json({ error: "Answers array is required" }, { status: 400 });
    }

    const admin = createServiceRoleClient();

    const { data: survey, error: surveyErr } = await admin
      .from("surveys")
      .select("id, startup_id, workspace_id, title, status")
      .eq("token", token)
      .maybeSingle();

    if (surveyErr || !survey) {
      return NextResponse.json({ error: "Survey not found" }, { status: 404 });
    }

    if (survey.status !== "active") {
      return NextResponse.json({ error: "Survey is closed" }, { status: 410 });
    }

    const computedRung = computeResponseRung(
      answers as SurveyResponseItem[],
      respondent_contact,
      Number(time_spent_seconds) || 0
    );

    // Insert response
    const { data: responseRow, error: respErr } = await admin
      .from("survey_responses")
      .insert({
        survey_id: survey.id,
        session_id: session_id || null,
        answers,
        respondent_name: respondent_name || null,
        respondent_contact: respondent_contact || null,
        time_spent_seconds: Number(time_spent_seconds) || 0,
        computed_rung: computedRung,
      })
      .select()
      .single();

    if (respErr) {
      return NextResponse.json({ error: respErr.message }, { status: 500 });
    }

    // Explicitly ensure survey response count increment
    await admin
      .from("surveys")
      .update({ response_count: (survey as any).response_count ? (survey as any).response_count + 1 : 1, updated_at: new Date().toISOString() })
      .eq("id", survey.id);

    // Map rung to EvidenceStrength
    const strengthMap: Record<number, EvidenceStrength> = {
      1: "opinion",
      2: "intent",
      3: "time_given",
      4: "contact_shared",
      5: "commitment",
    };
    const strength = strengthMap[computedRung] || "intent";

    // Auto-bridge into primary evidence table if not already inserted by DB trigger
    const firstAnswer = answers[0]?.answer_text || "Submitted response";
    const claimSnippet = firstAnswer.length > 110 ? firstAnswer.slice(0, 107) + "..." : firstAnswer;
    const claim = `Primary survey response (${survey.title}): "${claimSnippet}"`;

    await admin.from("evidence").insert({
      startup_id: survey.startup_id,
      workspace_id: survey.workspace_id,
      evidence_type: "primary",
      source_type: "survey",
      claim,
      strength,
      sample_size: 1,
      collected_at: new Date().toISOString(),
    });

    return NextResponse.json({
      success: true,
      response_id: responseRow.id,
      computed_rung: computedRung,
      strength,
      message: "Response recorded and folded into validation evidence successfully",
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
