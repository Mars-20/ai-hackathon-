// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Telegram Bot Initialization
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FIX F-036: Initialize bot on server startup and register webhook

import { createHmac } from "node:crypto";

let botInitialized = false;
let initPromise: Promise<void> | null = null;

/**
 * Initialize Telegram bot once on server startup
 * Safe to call multiple times - initialization happens only once
 */
export async function ensureBotInitialized(): Promise<void> {
  if (botInitialized) {
    return;
  }

  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    try {
      const token = process.env.TELEGRAM_BOT_TOKEN;
      if (!token) {
        console.warn("[Telegram] TELEGRAM_BOT_TOKEN not configured, bot disabled");
        return;
      }

      // Set webhook URL
      const webhookUrl =
        process.env.TELEGRAM_WEBHOOK_URL ||
        "https://validation-copilot.vercel.app/api/telegram/webhook";
      const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET || createHmac("sha256", token)
        .update("ai-os-telegram-webhook-v1")
        .digest("base64url");
      
      const response = await fetch(`https://api.telegram.org/bot${token}/setWebhook`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: webhookUrl,
          allowed_updates: ["message", "callback_query"],
          secret_token: webhookSecret,
        }),
      });

      const result = await response.json();
      
      if (!result.ok) {
        console.error("[Telegram] Failed to set webhook:", result);
        return;
      }

      console.log("[Telegram] Bot initialized successfully, webhook set to:", webhookUrl);
      botInitialized = true;
    } catch (error) {
      console.error("[Telegram] Bot initialization failed:", error);
      // Don't throw - bot failure should not break the app
    }
  })();

  return initPromise;
}

/**
 * Check if bot is currently initialized
 */
export function isBotInitialized(): boolean {
  return botInitialized;
}
