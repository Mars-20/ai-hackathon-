import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";
import { generateSurveyToken } from "@/lib/surveys";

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
    const { data: startup, error } = await admin
      .from("startups")
      .select("id, public_id, is_public, published_at, user_id, workspace_id")
      .eq("id", id)
      .maybeSingle();

    if (error || !startup) {
      return NextResponse.json({ error: "Startup not found" }, { status: 404 });
    }

    const origin = request.nextUrl.origin;
    const publicUrl = startup.public_id ? `${origin}/ar/m/${startup.public_id}` : null;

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
    const { data: startup, error } = await admin
      .from("startups")
      .select("id, public_id, is_public, user_id, workspace_id")
      .eq("id", id)
      .maybeSingle();

    if (error || !startup) {
      return NextResponse.json({ error: "Startup not found" }, { status: 404 });
    }

    // Verify ownership or workspace membership
    if (startup.user_id && startup.user_id !== user.id) {
      if (startup.workspace_id) {
        const { data: membership } = await admin
          .from("workspace_members")
          .select("id")
          .eq("workspace_id", startup.workspace_id)
          .eq("user_id", user.id)
          .maybeSingle();

        if (!membership) {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      }
    }

    const publicId = startup.public_id || generateSurveyToken();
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
    const publicUrl = `${origin}/ar/m/${publicId}`;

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
  _request: NextRequest,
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
