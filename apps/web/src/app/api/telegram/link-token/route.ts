import { createHash, randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { createServerSupabaseClient, createServiceRoleClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST() {
  const userClient = await createServerSupabaseClient();
  const { data: { user } } = await userClient.auth.getUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  if (!botToken) return NextResponse.json({ error: "Telegram bot is not configured" }, { status: 503 });

  try {
    const botResponse = await fetch(`https://api.telegram.org/bot${botToken}/getMe`, {
      cache: "no-store",
      signal: AbortSignal.timeout(5000),
    });
    const botInfo = await botResponse.json() as { ok?: boolean; result?: { username?: string } };
    const username = botInfo.ok ? botInfo.result?.username : undefined;
    if (!username || !/^[A-Za-z0-9_]{5,32}$/.test(username)) {
      return NextResponse.json({ error: "Could not identify the configured Telegram bot" }, { status: 503 });
    }

    const rawToken = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(rawToken).digest("hex");
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString();
    const admin = createServiceRoleClient();
    await admin.from("telegram_link_tokens").delete().eq("user_id", user.id);
    await admin.from("telegram_link_tokens").delete().lt("expires_at", new Date().toISOString());
    const { error } = await admin.from("telegram_link_tokens").insert({
      token_hash: tokenHash,
      user_id: user.id,
      expires_at: expiresAt,
    });
    if (error) throw error;

    return NextResponse.json({
      url: `https://t.me/${username}?start=${rawToken}`,
      expires_at: expiresAt,
    });
  } catch (error) {
    console.error("[Telegram] Failed to create account link token", error);
    return NextResponse.json({ error: "Could not create a Telegram link right now" }, { status: 503 });
  }
}
