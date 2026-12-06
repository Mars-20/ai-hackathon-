import { NextResponse } from "next/server";
import { mapMentorAdminRpcError, mentorAdminErrorResponse, normalizeMentorAdminPayload, parseMentorAdminAction, requirePlatformAdmin } from "@/lib/mentors/admin";
import { MentorTimeResolutionError } from "@/lib/mentors/time";

export async function POST(request: Request) {
  let parsedJson: unknown;
  try { parsedJson = await request.json(); } catch {
    return NextResponse.json({ error: "The request body must be valid JSON", code: "INVALID_JSON" }, { status: 400 });
  }
  const parsed = parseMentorAdminAction(parsedJson);
  if (!parsed.success) return NextResponse.json({ error: "Review the requested mentor change", code: "INVALID_ACTION", details: parsed.error.flatten() }, { status: 400 });
  try {
    const { userClient } = await requirePlatformAdmin();
    let payload: unknown;
    try {
      payload = normalizeMentorAdminPayload(parsed.data.action, parsed.data.payload);
    } catch (error) {
      if (error instanceof MentorTimeResolutionError) {
        return NextResponse.json({ error: "Choose a valid local time and timezone", code: error.code, choices: error.choices ?? [] }, { status: 400 });
      }
      throw error;
    }
    const { data, error } = await userClient.rpc("mentor_admin_action", {
      p_action: parsed.data.action,
      p_payload: payload,
      p_reason: parsed.data.reason ?? null,
    });
    if (error) {
      const mapped = mapMentorAdminRpcError(error);
      return NextResponse.json({ error: mapped.message, code: mapped.code }, { status: mapped.status });
    }
    return NextResponse.json({ result: data });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
