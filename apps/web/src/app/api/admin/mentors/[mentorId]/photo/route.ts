import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { mentorAdminErrorResponse, requirePlatformAdmin } from "@/lib/mentors/admin";

type Context = { params: Promise<{ mentorId: string }> };
const signatures: Record<string, (bytes: Uint8Array) => boolean> = {
  "image/jpeg": (bytes) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff,
  "image/png": (bytes) => bytes.length >= 8 && [137,80,78,71,13,10,26,10].every((byte, i) => bytes[i] === byte),
  "image/webp": (bytes) => bytes.length >= 12 && String.fromCharCode(...bytes.slice(0,4)) === "RIFF" && String.fromCharCode(...bytes.slice(8,12)) === "WEBP",
};
const extensions: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

export async function POST(request: Request, context: Context) {
  try {
    const { userClient, service } = await requirePlatformAdmin();
    const { mentorId } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(mentorId)) {
      return NextResponse.json({ error: "Invalid mentor identifier", code: "INVALID_MENTOR_ID" }, { status: 400 });
    }
    let form: FormData;
    try { form = await request.formData(); } catch {
      return NextResponse.json({ error: "Upload a supported image file", code: "INVALID_IMAGE" }, { status: 400 });
    }
    const file = form.get("file");
    if (!(file instanceof File) || file.size === 0 || file.size > 2 * 1024 * 1024 || !signatures[file.type]) {
      return NextResponse.json({ error: "Use a JPEG, PNG, or WebP image up to 2 MB", code: "INVALID_IMAGE" }, { status: 400 });
    }
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (!signatures[file.type]!(bytes)) return NextResponse.json({ error: "The image contents do not match the selected format", code: "INVALID_IMAGE_CONTENT" }, { status: 400 });
    const { data: mentor, error: mentorError } = await service.from("mentor_profiles").select("id").eq("id", mentorId).maybeSingle();
    if (mentorError) return NextResponse.json({ error: "Mentor profile could not be checked", code: "MENTOR_UNAVAILABLE" }, { status: 500 });
    if (!mentor) return NextResponse.json({ error: "Mentor profile was not found", code: "MENTOR_NOT_FOUND" }, { status: 404 });
    const { data: existing } = await service.from("mentor_private_contacts").select("photo_path").eq("mentor_id", mentorId).maybeSingle();
    const path = `${mentorId}/${randomUUID()}.${extensions[file.type]}`;
    const { error: uploadError } = await service.storage.from("mentor-photos").upload(path, file, { contentType: file.type, cacheControl: "3600", upsert: false });
    if (uploadError) return NextResponse.json({ error: "Photo upload failed", code: "PHOTO_UPLOAD_FAILED" }, { status: 500 });
    const { error: saveError } = await userClient.rpc("mentor_admin_action", {
      p_action: "upsert_contact",
      p_payload: { mentor_id: mentorId, photo_path: path },
      p_reason: "Mentor photo updated",
    });
    if (saveError) {
      await service.storage.from("mentor-photos").remove([path]);
      return NextResponse.json({ error: "Photo could not be attached to the mentor profile", code: "PHOTO_SAVE_FAILED" }, { status: 500 });
    }
    const oldPath = typeof existing?.photo_path === "string" ? existing.photo_path : null;
    if (oldPath && oldPath !== path) await service.storage.from("mentor-photos").remove([oldPath]);
    return NextResponse.json({ saved: true, photo_url: `/api/mentors/${mentorId}/photo` });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
