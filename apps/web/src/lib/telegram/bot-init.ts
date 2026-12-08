// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Telegram Bot Initialization
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FIX F-036: Initialize bot on server startup

let botInitialized = false;
let initPromise: Promise<void> | null = null;

/**
 * Mark the bot runtime as initialized without changing Telegram's webhook.
 * Webhook registration is an explicit deployment operation; doing it from
 * serverless startup can race across cold starts and clear the secret token.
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

      console.log("[Telegram] Bot runtime initialized; webhook configuration is managed separately.");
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
