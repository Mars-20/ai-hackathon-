import { NextResponse } from "next/server";
import { mentorAdminErrorResponse, mapMentorAdminRpcError, requirePlatformAdmin } from "@/lib/mentors/admin";

type Context = { params: Promise<{ taskId: string }> };

export async function GET(_request: Request, context: Context) {
  try {
    const { userClient } = await requirePlatformAdmin();
    const { taskId } = await context.params;
    const { data, error } = await userClient.from("mentor_link_revocations")
      .select("id,task_kind,status,mentor_id,slot_id,provider,secret_to_revoke,created_at,completed_at")
      .eq("id", taskId).maybeSingle();
    if (error) return NextResponse.json({ error: "Coordination task is temporarily unavailable", code: "TASK_UNAVAILABLE" }, { status: 500 });
    if (!data) return NextResponse.json({ error: "Coordination task was not found", code: "TASK_NOT_FOUND" }, { status: 404 });
    return NextResponse.json({ task: data });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}

export async function POST(_request: Request, context: Context) {
  try {
    const { userClient } = await requirePlatformAdmin();
    const { taskId } = await context.params;
    const { data, error } = await userClient.rpc("mentor_admin_action", {
      p_action: "confirm_revocation",
      p_payload: { task_id: taskId },
      p_reason: "Revocation confirmed by platform administrator",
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
