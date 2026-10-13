import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { generateSurveyToken } from "@/lib/surveys";

type Admin = ReturnType<typeof createServiceRoleClient>;

interface StartupGate {
  owner_id: string | null;
  workspace_id: string | null;
  public_id?: string | null;
  is_public?: boolean | null;
  published_at?: string | null;
}

async function requireWriteAccess(
  admin: Admin,
  startupId: string,
  userId: string
): Promise<{ startup: StartupGate } | { error: "not_found" | "forbidden" }> {
  const { data: startup, error } = await admin
    .from("startups")
    .select("id, public_id, is_public, published_at, owner_id, workspace_id")
    .eq("id", startupId)
    .maybeSingle();

  if (error || !startup) return { error: "not_found" as const };
  const s = startup as unknown as StartupGate;
  if (s.owner_id === userId) return { startup: s };
  if (!s.workspace_id) return { error: "forbidden" as const };
  const { data: membership } = await admin
    .from("workspace_members")
    .select("id")
    .eq("workspace_id", s.workspace_id)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership) return { error: "forbidden" as const };
  return { startup: s };
}

function toStatus(e: "not_found" | "forbidden") {
  return e === "not_found" ? 404 : 403;
}

function localeFrom(request: NextRequest): "ar" | "en" {
  const seg = request.nextUrl.pathname.split("/")[1];
  return seg === "en" ? "en" : "ar";
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createServiceRoleClient();
    const gate = await requireWriteAccess(admin, id, user.id);
    if ("error" in gate) {
      const status = toStatus(gate.error);
      return NextResponse.json({ error: gate.error === "not_found" ? "Startup not found" : "Forbidden" }, { status });
    }
    const startup = gate.startup as unknown as { public_id: string | null; is_public: boolean | null; published_at: string | null };

    const origin = request.nextUrl.origin;
    const locale = localeFrom(request);
    const publicUrl = startup.public_id ? `${origin}/${locale}/m/${startup.public_id}` : null;

    return NextResponse.json({
      is_public: Boolean(startup.is_public),
      public_id: startup.public_id,
      published_at: startup.published_at,
      public_url: publicUrl,
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createServiceRoleClient();
    const gate = await requireWriteAccess(admin, id, user.id);
    if ("error" in gate) {
      const status = toStatus(gate.error);
      return NextResponse.json({ error: gate.error === "not_found" ? "Startup not found" : "Forbidden" }, { status });
    }
    const startup = gate.startup as unknown as { public_id: string | null; is_public: boolean | null };

    const shouldRotate = !startup.public_id || startup.is_public === false;
    const publicId = shouldRotate ? generateSurveyToken() : (startup.public_id as string);
    const now = new Date().toISOString();

    const { error: updateErr } = await admin
      .from("startups")
      .update({
        public_id: publicId,
        is_public: true,
        published_at: now,
      })
      .eq("id", id);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    const origin = request.nextUrl.origin;
    const locale = localeFrom(request);
    const publicUrl = `${origin}/${locale}/m/${publicId}`;

    return NextResponse.json({
      success: true,
      is_public: true,
      public_id: publicId,
      published_at: now,
      public_url: publicUrl,
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createServiceRoleClient();
    const gate = await requireWriteAccess(admin, id, user.id);
    if ("error" in gate) {
      const status = toStatus(gate.error);
      return NextResponse.json({ error: gate.error === "not_found" ? "Startup not found" : "Forbidden" }, { status });
    }

    const { error: updateErr } = await admin
      .from("startups")
      .update({ is_public: false })
      .eq("id", id);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      is_public: false,
      message: "Public memo revoked",
    });
  } catch (err) {
    return NextResponse.json({ error: String(err) }, { status: 500 });
  }
}
