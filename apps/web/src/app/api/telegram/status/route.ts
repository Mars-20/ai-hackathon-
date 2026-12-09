import { NextResponse } from "next/server";

import { createServerSupabaseClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  const { data, error } = await supabase
    .from("telegram_user_links")
    .select("telegram_username, linked_at")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[Telegram] Could not read account link status:", error.code);
    return NextResponse.json(
      { error: "Could not load Telegram connection status" },
      { status: 500, headers: { "Cache-Control": "no-store" } },
    );
  }

  return NextResponse.json(
    {
      linked: data !== null,
      username: data?.telegram_username ?? null,
      linkedAt: data?.linked_at ?? null,
    },
    { headers: { "Cache-Control": "no-store, max-age=0" } },
  );
}
