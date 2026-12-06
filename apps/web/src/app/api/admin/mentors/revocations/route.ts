import { NextResponse } from "next/server";
import { mentorAdminErrorResponse, requirePlatformAdmin } from "@/lib/mentors/admin";

export async function GET(_request: Request) {
  try {
    const { service } = await requirePlatformAdmin();
    const { data, error } = await service.from("mentor_link_revocations")
      .select("id,task_kind,status,mentor_id,slot_id,provider,created_at,completed_at")
      .order("created_at", { ascending: true }).limit(200);
    if (error) return NextResponse.json({ error: "Coordination queue is temporarily unavailable", code: "REVOCATIONS_UNAVAILABLE" }, { status: 500 });
    const tasks = (Array.isArray(data) ? data : []).map((row) => ({
      id: row.id,
      task_kind: row.task_kind,
      status: row.status,
      mentor_id: row.mentor_id,
      slot_id: row.slot_id,
      provider: row.provider,
      created_at: row.created_at,
      completed_at: row.completed_at,
    }));
    return NextResponse.json({ tasks });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
