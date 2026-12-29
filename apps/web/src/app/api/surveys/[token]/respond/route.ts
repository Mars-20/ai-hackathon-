import { NextRequest, NextResponse } from "next/server";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { computeResponseRung, type SurveyResponseItem } from "@/lib/surveys";
import type { EvidenceStrength } from "@/lib/types";

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== "string") return null;
  const t = v.slice(0, max).trim();
  return t || null;
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> }
) {
  let isArabic = false;
  try {
    const { token } = await params;
    const body = await request.json();
    const { answers, respondent_name, respondent_contact, time_spent_seconds, session_id } = body;
    isArabic = body.locale === "ar";

    if (!Array.isArray(answers) || answers.length === 0 || answers.length > 50) {
      return NextResponse.json({ error: isArabic ? "يجب إرسال إجابة واحدة على الأقل (حتى 50)." : "Answers array is required (1-50)" }, { status: 400 });
    }
    for (const a of answers as unknown[]) {
      if (!a || typeof a !== "object" || typeof (a as { question_id?: unknown }).question_id !== "string") {
        return NextResponse.json({ error: isArabic ? "معرّف السؤال مطلوب لكل إجابة." : "Each answer needs question_id" }, { status: 400 });
      }
      const text = (a as { answer_text?: unknown }).answer_text;
      if (typeof text !== "string" || text.length === 0 || text.length > 2000) {
        return NextResponse.json({ error: isArabic ? "يجب أن يكون نص الإجابة بين حرف واحد و2000 حرف." : "Each answer_text must be string 1-2000" }, { status: 400 });
      }
    }

    const respondentName = clean(respondent_name, 200);
    const respondentContact = clean(respondent_contact, 320);

    const admin = createServiceRoleClient();

    const { data: survey, error: surveyErr } = await admin
      .from("surveys")
      .select("id, startup_id, workspace_id, title, status")
      .eq("token", token)
      .maybeSingle();

    if (surveyErr || !survey) {
      return NextResponse.json({ error: isArabic ? "الاستبيان غير متاح." : "Survey not found" }, { status: 404 });
    }

    if ((survey as { status: string }).status !== "active") {
      return NextResponse.json({ error: isArabic ? "أُغلق هذا الاستبيان." : "Survey is closed" }, { status: 410 });
    }

    const computedRung = computeResponseRung(
      answers as SurveyResponseItem[],
      respondentContact,
      Number(time_spent_seconds) || 0
    );

    // Insert response only — DB trigger trg_survey_response_inserted owns
    // response_count increment + evidence bridging (single-writer).
    const { data: responseRow, error: respErr } = await admin
      .from("survey_responses")
      .insert({
        survey_id: (survey as { id: string }).id,
        session_id: typeof session_id === "string" ? session_id.slice(0, 128) : null,
        answers,
        respondent_name: respondentName,
        respondent_contact: respondentContact,
        time_spent_seconds: Number(time_spent_seconds) || 0,
        computed_rung: computedRung,
      })
      .select()
      .single();

    if (respErr) {
      console.error("[survey] response insert failed", respErr);
      return NextResponse.json({ error: isArabic ? "تعذر تسجيل الرد الآن. أعد المحاولة." : "Could not record your response. Please retry." }, { status: 500 });
    }

    // Map rung to EvidenceStrength (for response payload; trigger maps independently for the row).
    const strengthMap: Record<number, EvidenceStrength> = {
      1: "opinion",
      2: "intent",
      3: "time_given",
      4: "contact_shared",
      5: "commitment",
    };
    const strength = strengthMap[computedRung] || "intent";

    return NextResponse.json({
      success: true,
      response_id: (responseRow as { id: string }).id,
      computed_rung: computedRung,
      strength,
      message: "Response recorded and folded into validation evidence successfully",
    });
  } catch (err) {
    console.error("[survey] response failed", err);
    return NextResponse.json({ error: isArabic ? "تعذر تسجيل الرد الآن. أعد المحاولة." : "Could not record your response. Please retry." }, { status: 500 });
  }
}
