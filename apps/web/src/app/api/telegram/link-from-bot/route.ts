import { createHash } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  const userClient = await createServerSupabaseClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in before linking Telegram." }, { status: 401 });

  let token: unknown;
  try {
    ({ token } = await request.json());
  } catch {
    return NextResponse.json({ error: "Invalid Telegram link." }, { status: 400 });
  }
  if (typeof token !== "string" || token.length < 32 || token.length > 128) {
    return NextResponse.json({ error: "Invalid Telegram link." }, { status: 400 });
  }

  const tokenHash = createHash("sha256").update(token).digest("hex");
  const admin = createServiceRoleClient();
  const { data: linked, error } = await admin.rpc("complete_telegram_platform_link", {
    p_token_hash: tokenHash,
    p_user_id: user.id,
  });

  if (error) {
    console.error("[Telegram] Failed to complete platform link:", error.code);
    return NextResponse.json({ error: "Could not verify the Telegram link. Please try again." }, { status: 500 });
  }
  if (linked !== true) {
    return NextResponse.json({ error: "This link is invalid, expired, or already used. Send /link to the bot for a new one." }, { status: 410 });
  }

  return NextResponse.json({ success: true });
}
