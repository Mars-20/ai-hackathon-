import { NextResponse } from "next/server";
import { mentorAdminErrorResponse, requirePlatformAdmin } from "@/lib/mentors/admin";

export async function GET() {
  try {
    const { service } = await requirePlatformAdmin();
    const { data, error } = await service.from("mentor_bookings")
      .select("id,user_id,mentor_id,offering_id,slot_id,price_minor,currency,duration_minutes,start_at,end_at,status,admin_followup_status,cancellation_reason,mentor_profiles(display_name,slug)")
      .order("start_at", { ascending: true }).limit(500);
    if (error) return NextResponse.json({ error: "Booking queue is temporarily unavailable", code: "BOOKINGS_UNAVAILABLE" }, { status: 500 });
    const rows = Array.isArray(data) ? data : [];
    const userIds = [...new Set(rows.map((row) => row.user_id).filter((id): id is string => typeof id === "string"))];
    const users = await Promise.all(userIds.map(async (id) => {
      const { data: result } = await service.auth.admin.getUserById(id);
      return [id, result.user ? { email: result.user.email ?? null, name: result.user.user_metadata?.full_name ?? null } : null] as const;
    }));
    const userMap = new Map(users);
    return NextResponse.json({ bookings: rows.map((row) => ({ ...row, user_contact: userMap.get(row.user_id) ?? null })) });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
