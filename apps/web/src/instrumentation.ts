// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Next.js Instrumentation - Server Startup Hook
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Runs once on server startup (Node.js runtime only)
// https://nextjs.org/docs/app/building-your-application/optimizing/instrumentation

export async function register() {
  // Only run on server
  if (process.env.NEXT_RUNTIME === "nodejs") {
    try {
      // ✅ FIX F-036: Initialize Telegram bot on server startup
      const { ensureBotInitialized } = await import("./lib/telegram/bot-init");
      await ensureBotInitialized();
    } catch (error) {
      // Non-critical: bot initialization failure should not prevent app startup
      console.warn("[Instrumentation] Telegram bot initialization failed:", error);
    }
  }
}
