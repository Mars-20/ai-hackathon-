import { NextResponse } from "next/server";
import { mentorAdminErrorResponse, requirePlatformAdmin } from "@/lib/mentors/admin";

export async function GET() {
  try {
    const { service } = await requirePlatformAdmin();
    const { data, error } = await service.from("mentor_profiles")
      .select("id,slug,display_name,bio,timezone,status,revision,created_at,updated_at,mentor_offerings(id,category_id,specialty_id,title_en,title_ar,duration_minutes,price_minor,currency,modality,revision,is_active),mentor_private_contacts(email,phone,preferred_contact),mentor_availability_slots(id,offering_id,start_at,end_at,timezone,status,revision,mentor_bookings(id,status))")
      .order("created_at", { ascending: false }).limit(200);
    if (error) return NextResponse.json({ error: "Mentor catalog is temporarily unavailable", code: "CATALOG_UNAVAILABLE" }, { status: 500 });
    const mentors = (Array.isArray(data) ? data : []).map((row) => ({
      id: row.id,
      slug: row.slug,
      display_name: row.display_name,
      bio: row.bio,
      timezone: row.timezone,
      status: row.status,
      revision: row.revision,
      created_at: row.created_at,
      updated_at: row.updated_at,
      offerings: Array.isArray(row.mentor_offerings) ? row.mentor_offerings : [],
      slots: Array.isArray(row.mentor_availability_slots) ? row.mentor_availability_slots : [],
      contact: Array.isArray(row.mentor_private_contacts) ? row.mentor_private_contacts[0] ?? null : row.mentor_private_contacts ?? null,
    }));
    return NextResponse.json({ mentors });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
