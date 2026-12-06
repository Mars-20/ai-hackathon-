import { NextResponse } from "next/server";
import { getRequestServiceClient, getRequestUserClient } from "@/lib/supabase/server";
import { publicError } from "@/lib/mentors/queries";

type Context = { params: Promise<{ mentorId: string }> };

export async function GET(_request: Request, context: Context) {
  const userClient = await getRequestUserClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const { mentorId } = await context.params;
  const service = await getRequestServiceClient();
  const { data: mentor, error: mentorError } = await service.from("mentor_profiles")
    .select("id").eq("id", mentorId).eq("status", "published").maybeSingle();
  if (mentorError) return NextResponse.json(publicError(500, "PHOTO_UNAVAILABLE", "The mentor photo is temporarily unavailable"), { status: 500 });
  if (!mentor) return NextResponse.json(publicError(404, "MENTOR_NOT_FOUND", "This mentor is not available"), { status: 404 });
  const { data: contact, error: contactError } = await service.from("mentor_private_contacts")
    .select("photo_path").eq("mentor_id", mentorId).maybeSingle();
  if (contactError) return NextResponse.json(publicError(500, "PHOTO_UNAVAILABLE", "The mentor photo is temporarily unavailable"), { status: 500 });
  const path = typeof contact?.photo_path === "string" ? contact.photo_path : "";
  if (!path || path.includes("..") || path.startsWith("/")) return NextResponse.json(publicError(404, "PHOTO_NOT_FOUND", "No mentor photo is available"), { status: 404 });
  const { data, error } = await service.storage.from("mentor-photos").createSignedUrl(path, 300);
  if (error || !data?.signedUrl) return NextResponse.json(publicError(500, "PHOTO_UNAVAILABLE", "The mentor photo is temporarily unavailable"), { status: 500 });
  return NextResponse.json({ url: data.signedUrl, expires_in_seconds: 300 });
}
