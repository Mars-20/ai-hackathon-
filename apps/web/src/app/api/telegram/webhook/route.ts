// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Telegram Webhook Handler
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FIX F-036: Receive updates from Telegram Bot API and route to command handlers

import { NextRequest, NextResponse } from "next/server";
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { getUserIdFromTelegram } from "@/lib/telegram/user-mapping";
import { createServiceRoleClient } from "@/lib/supabase/server";
import { getLastTrace, getTraceHistory, formatTraceMessage } from "@/lib/telegram/trace-storage";
import { routePlatformTelegramUpdate } from "@/lib/telegram/platform-router";

export const runtime = "nodejs";
export const maxDuration = 180;

interface TelegramMessage {
  chat: { id: number; type?: string };
  text?: string;
  from?: {
    id: number;
    username?: string;
    first_name?: string;
    last_name?: string;
    language_code?: string;
  };
}

interface TelegramUpdate {
  update_id: number;
  message?: TelegramMessage;
  callback_query?: {
    id: string;
    from: { id: number; username?: string };
    data?: string;
    message?: { chat?: { id?: number; type?: string } };
  };
}

/**
 * Send a message to Telegram user
 */
async function sendTelegramMessage(
  chatId: number,
  text: string,
  token: string,
  options?: {
    parse_mode?: "HTML" | "Markdown";
    reply_markup?: any;
  }
): Promise<boolean> {
  try {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: options?.parse_mode || "HTML",
        reply_markup: options?.reply_markup,
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      console.error("[Telegram] Failed to send message:", response.status, errorText);
      return false;
    }

    return true;
  } catch (error) {
    console.error("[Telegram] Exception sending message:", error);
    return false;
  }
}

/**
 * Create inline keyboard for interactive buttons
 */
function createInlineKeyboard(buttons: Array<{ text: string; callback_data: string }[]>) {
  return {
    inline_keyboard: buttons,
  };
}

/**
 * Format cost with appropriate currency
 */
function formatCost(cost: number): string {
  if (cost === 0) return "Free / مجاني";
  if (cost < 0.01) return `$${cost.toFixed(6)}`;
  return `$${cost.toFixed(4)}`;
}

/**
 * Format relative time (e.g., "5 minutes ago")
 */
function formatRelativeTime(timestamp: string, locale: "ar" | "en" = "en"): string {
  const now = Date.now();
  const then = new Date(timestamp).getTime();
  const diffMs = now - then;
  
  const minutes = Math.floor(diffMs / 60000);
  const hours = Math.floor(diffMs / 3600000);
  const days = Math.floor(diffMs / 86400000);
  
  if (locale === "ar") {
    if (minutes < 1) return "الآن";
    if (minutes < 60) return `منذ ${minutes} دقيقة`;
    if (hours < 24) return `منذ ${hours} ساعة`;
    return `منذ ${days} يوم`;
  } else {
    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;
    if (hours < 24) return `${hours}h ago`;
    return `${days}d ago`;
  }
}

export async function POST(req: NextRequest) {
  try {
    const token = process.env.TELEGRAM_BOT_TOKEN;
    if (!token) {
      console.error("[Telegram] TELEGRAM_BOT_TOKEN not configured");
      return NextResponse.json({ error: "Bot not configured" }, { status: 500 });
    }
    const expectedWebhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET || createHmac("sha256", token)
      .update("ai-os-telegram-webhook-v1")
      .digest("base64url");
    const providedWebhookSecret = req.headers.get("x-telegram-bot-api-secret-token");
    if (!providedWebhookSecret) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const expectedSecretBytes = Buffer.from(expectedWebhookSecret);
    const providedSecretBytes = Buffer.from(providedWebhookSecret);
    if (
      expectedSecretBytes.length !== providedSecretBytes.length ||
      !timingSafeEqual(expectedSecretBytes, providedSecretBytes)
    ) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    // Parse JSON body
    let update: TelegramUpdate;
    try {
      update = (await req.json()) as TelegramUpdate;
    } catch (parseError) {
      console.error("[Telegram Webhook] JSON parse error:", parseError);
      return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
    }
    
    if (await routePlatformTelegramUpdate(update, token)) {
      return NextResponse.json({ ok: true });
    }

    // Ignore unsupported updates after handling platform callbacks and text.
    if (!update.message || !update.message.text) return NextResponse.json({ ok: true });

    const { chat, text, from } = update.message;
    if (!chat || typeof chat.id !== "number") {
      console.error("[Telegram Webhook] Invalid chat structure");
      return NextResponse.json({ error: "Invalid chat data" }, { status: 400 });
    }
    const chatId = chat.id;
    const telegramUserId = from?.id?.toString() || "";
    const commandText = text.trim();
    const userName = from?.first_name || "User";

    // Never log private message contents or Telegram identifiers.
    console.log("[Telegram Webhook] Legacy command received", {
      command: commandText.split(/\s+/)[0],
    });

    // Command routing
    let responseText = "";
    let replyMarkup: any = undefined;

    const commandName = commandText.split(/\s+/, 1)[0].split("@")[0].toLowerCase();
    if (commandName === "/start") {
      const startToken = commandText.trim().split(/\s+/, 2)[1];
      if (startToken) {
        const tokenHash = createHash("sha256").update(startToken).digest("hex");
        const admin = createServiceRoleClient();
        const { data: linkedUserId, error } = await admin.rpc("consume_telegram_link_token", {
          p_token_hash: tokenHash,
          p_telegram_user_id: telegramUserId,
          p_telegram_username: from?.username || null,
        });
        if (error) console.error("[Telegram] Account-link token redemption failed:", error.code);
        responseText = linkedUserId
          ? "✅ تم ربط حسابك بنجاح. أرسل /help لعرض الأوامر المتاحة."
          : "❌ رابط الربط غير صالح أو منتهي الصلاحية أو مستخدم بالفعل. أنشئ رابطاً جديداً من المنصة.";
      } else {
        responseText = `مرحباً ${userName}! 👋
أنا بوت AI-OS، مساعدك الذكي لمتابعة تنفيذ الوكلاء 🤖

Welcome ${userName}! 👋
I'm your AI-OS assistant for tracking agent executions.

<b>📋 Available Commands:</b>
/trace - Last execution trace
/history - Recent runs
/stats - Your usage statistics
/help - Full command list
/status - Bot & system status`;

      // Add inline keyboard
      replyMarkup = createInlineKeyboard([
        [
          { text: "📊 Get Trace", callback_data: "cmd_trace" },
          { text: "📝 History", callback_data: "cmd_history" },
        ],
        [
          { text: "📈 Statistics", callback_data: "cmd_stats" },
          { text: "❓ Help", callback_data: "cmd_help" },
        ],
      ]);
      }
    } else if (commandText === "/help") {
      responseText = `📚 <b>Available Commands / الأوامر المتاحة</b>

<b>🔍 Trace & History:</b>
/trace - Get your last agent execution trace
       آخر تتبع لتنفيذ الوكيل
/history - See your recent runs (last 10)
         سجل التشغيلات الأخيرة
/last [n] - Get last N traces (1-10)
          آخر N تتبعات

<b>📊 Statistics:</b>
/stats - Your usage statistics
       إحصائيات الاستخدام
/cost - Total cost summary
      ملخص التكاليف

<b>🔗 Account Management:</b>
/link - Get linking instructions
      تعليمات ربط الحساب
/unlink - Unlink your account
        إلغاء ربط الحساب
/status - Check your link status
        التحقق من حالة الربط

<b>ℹ️ Information:</b>
/help - This help message
      هذه الرسالة
/about - About AI-OS bot
       حول البوت
/status - Bot system status
        حالة النظام

<b>💡 Tips:</b>
• Link your account to access all features
• Traces are stored for 24 hours
• Use /stats to monitor your usage`;
    } else if (commandText === "/trace" || commandText.startsWith("/last")) {
      if (!telegramUserId) {
        responseText = `❌ Error: Could not identify your Telegram account.`;
      } else {
        const userId = await getUserIdFromTelegram(telegramUserId);
        
        if (!userId) {
          const linkUrl = process.env.NEXT_PUBLIC_APP_URL 
            ? `${process.env.NEXT_PUBLIC_APP_URL}/settings/telegram`
            : "your AI-OS dashboard";
          
          responseText = `🔗 <b>Link Required / الربط مطلوب</b>

Please link your Telegram account to AI-OS first:
${linkUrl}

الرجاء ربط حساب Telegram بـ AI-OS أولاً:
${linkUrl}

Use /link for detailed instructions.
استخدم /link للحصول على تعليمات مفصلة.`;
        } else {
          // Check if user wants specific number of traces
          const match = commandText.match(/\/last\s+(\d+)/);
          const count = match ? Math.min(parseInt(match[1]), 10) : 1;
          
          if (count === 1) {
            const trace = getLastTrace(userId);
            
            if (!trace) {
              responseText = `📭 <b>No Recent Runs / لا توجد عمليات حديثة</b>

No agent executions found. Run the AI-OS Validation Copilot to see traces here.

لم يتم العثور على عمليات للوكيل. قم بتشغيل مساعد التحقق AI-OS لرؤية التتبعات هنا.`;
            } else {
              responseText = formatTraceMessage(trace);
              responseText += `\n\n💡 Use /last 5 to see last 5 traces`;
            }
          } else {
            const traces = getTraceHistory(userId, count);
            
            if (traces.length === 0) {
              responseText = `📭 No traces found.`;
            } else {
              responseText = `📊 <b>Last ${traces.length} Runs</b>\n\n`;
              traces.forEach((t, i) => {
                responseText += `${i + 1}. <b>${t.skillName}</b>\n`;
                responseText += `   ${formatRelativeTime(t.timestamp)} | ${formatCost(t.cost)}\n`;
                responseText += `   ${t.eventCount} events | ${t.grounded_search_calls.length} searches\n\n`;
              });
              responseText += `Use /trace to see detailed trace.`;
            }
          }
        }
      }
    } else if (commandText === "/history") {
      if (!telegramUserId) {
        responseText = `❌ Error: Could not identify your Telegram account.`;
      } else {
        const userId = await getUserIdFromTelegram(telegramUserId);
        
        if (!userId) {
          responseText = `🔗 <b>Link Required / الربط مطلوب</b>

Please link your Telegram account to AI-OS first.
الرجاء ربط حساب Telegram أولاً.

Use /link for instructions.`;
        } else {
          const history = getTraceHistory(userId, 10);
          
          if (history.length === 0) {
            responseText = `📭 <b>No History / لا يوجد سجل</b>

No agent executions found.
لم يتم العثور على عمليات.`;
          } else {
            const totalCost = history.reduce((sum, t) => sum + t.cost, 0);
            const totalEvents = history.reduce((sum, t) => sum + t.eventCount, 0);
            
            responseText = `📊 <b>Recent Runs / التشغيلات الأخيرة</b>\n\n`;
            responseText += `Total: ${history.length} runs | ${formatCost(totalCost)} | ${totalEvents} events\n\n`;
            
            history.forEach((t, i) => {
              const time = formatRelativeTime(t.timestamp);
              responseText += `${i + 1}. <b>${t.skillName}</b>\n`;
              responseText += `   ${time} | ${formatCost(t.cost)} | ${t.eventCount} events\n`;
              if (t.verifier_decision) {
                const emoji = t.verifier_decision.status === "passed" ? "✅" : "❌";
                responseText += `   ${emoji} Verifier: ${t.verifier_decision.status}\n`;
              }
              responseText += `\n`;
            });
            
            responseText += `💡 Use /stats for detailed statistics`;
          }
        }
      }
    } else if (commandText === "/stats" || commandText === "/cost") {
      if (!telegramUserId) {
        responseText = `❌ Error: Could not identify your Telegram account.`;
      } else {
        const userId = await getUserIdFromTelegram(telegramUserId);
        
        if (!userId) {
          responseText = `🔗 Link Required. Use /link for instructions.`;
        } else {
          const history = getTraceHistory(userId, 10);
          
          if (history.length === 0) {
            responseText = `📊 <b>No Statistics Available</b>\n\nRun some agent executions first!`;
          } else {
            const totalCost = history.reduce((sum, t) => sum + t.cost, 0);
            const avgCost = totalCost / history.length;
            const totalEvents = history.reduce((sum, t) => sum + t.eventCount, 0);
            const totalSearches = history.reduce((sum, t) => sum + t.grounded_search_calls.length, 0);
            
            const passedVerifier = history.filter(t => t.verifier_decision?.status === "passed").length;
            const failedVerifier = history.filter(t => t.verifier_decision?.status === "failed").length;
            
            responseText = `📊 <b>Usage Statistics / إحصائيات الاستخدام</b>\n\n`;
            responseText += `<b>💰 Cost Summary:</b>\n`;
            responseText += `   Total: ${formatCost(totalCost)}\n`;
            responseText += `   Average: ${formatCost(avgCost)}/run\n`;
            responseText += `   Runs: ${history.length}\n\n`;
            
            responseText += `<b>📈 Activity:</b>\n`;
            responseText += `   Total Events: ${totalEvents}\n`;
            responseText += `   Avg Events/Run: ${Math.round(totalEvents / history.length)}\n`;
            responseText += `   Grounded Searches: ${totalSearches}\n\n`;
            
            if (passedVerifier + failedVerifier > 0) {
              responseText += `<b>✅ Verifier Results:</b>\n`;
              responseText += `   Passed: ${passedVerifier}\n`;
              responseText += `   Failed: ${failedVerifier}\n`;
              responseText += `   Success Rate: ${Math.round((passedVerifier / (passedVerifier + failedVerifier)) * 100)}%\n\n`;
            }
            
            responseText += `<b>🕒 Last Activity:</b>\n`;
            responseText += `   ${formatRelativeTime(history[0].timestamp)}\n`;
          }
        }
      }
    } else if (commandName === "/link") {
      if (!telegramUserId) {
        responseText = "تعذر تحديد حساب تيليجرام. حاول إرسال /link مرة أخرى.";
      } else {
        const rawLinkToken = randomBytes(32).toString("base64url");
        const tokenHash = createHash("sha256").update(rawLinkToken).digest("hex");
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
        const admin = createServiceRoleClient();
        await admin.from("telegram_platform_link_tokens").delete().eq("telegram_user_id", telegramUserId);
        await admin.from("telegram_platform_link_tokens").delete().lt("expires_at", new Date().toISOString());
        const { error } = await admin.from("telegram_platform_link_tokens").insert({
          token_hash: tokenHash,
          telegram_user_id: telegramUserId,
          telegram_username: from?.username || null,
          expires_at: expiresAt,
        });

        if (error) {
          console.error("[Telegram] Could not create platform link token:", error.code);
          responseText = "تعذر إنشاء رابط الربط الآن. حاول مرة أخرى بعد قليل.";
        } else {
          const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://validation-copilot.vercel.app";
          const locale = from?.language_code?.toLowerCase().startsWith("ar") ? "ar" : "en";
          const linkUrl = new URL(`/${locale}/settings/telegram`, appUrl);
          linkUrl.searchParams.set("telegram_link", rawLinkToken);

          responseText = `🔗 <b>Link Your Account / ربط حسابك</b>

<b>📝 Instructions:</b>

1️⃣ Open this secure one-time link (valid for 15 minutes):
   ${linkUrl.toString()}

2️⃣ Sign in to your AI-OS account
   قم بتسجيل الدخول إلى حسابك

3️⃣ Confirm linking your Telegram account on the page
   أكّد ربط حساب تيليجرام في الصفحة

<b>✨ Benefits:</b>
• Get real-time agent traces
• Track your usage statistics
• Monitor costs and performance
• Access all bot features

<b>🔒 Privacy:</b>
Your Telegram account is linked only after you confirm while signed in. This link expires in 15 minutes.`;
        }
      }
    } else if (commandText === "/status") {
      if (!telegramUserId) {
        responseText = `❌ Error: Could not identify your Telegram account.`;
      } else {
        const userId = await getUserIdFromTelegram(telegramUserId);
        const isLinked = !!userId;
        
        responseText = `🔧 <b>System Status / حالة النظام</b>\n\n`;
        
        // Bot status
        responseText += `<b>🤖 Bot Status:</b>\n`;
        responseText += `   Status: ✅ Online\n`;
        responseText += `   Version: 1.0.0\n`;
        responseText += `   Uptime: Running\n\n`;
        
        // User link status
        responseText += `<b>🔗 Account Status:</b>\n`;
        if (isLinked) {
          responseText += `   Link: ✅ Connected\n`;
          responseText += `   User ID: ${userId.slice(0, 8)}...\n`;
          
          const lastTrace = getLastTrace(userId);
          if (lastTrace) {
            responseText += `   Last Activity: ${formatRelativeTime(lastTrace.timestamp)}\n`;
          }
        } else {
          responseText += `   Link: ❌ Not connected\n`;
          responseText += `   Use /link to connect\n`;
        }
        
        responseText += `\n<b>📊 Available Features:</b>\n`;
        responseText += `   ${isLinked ? '✅' : '❌'} Trace retrieval\n`;
        responseText += `   ${isLinked ? '✅' : '❌'} History tracking\n`;
        responseText += `   ${isLinked ? '✅' : '❌'} Statistics\n`;
        responseText += `   ✅ Help & Support\n`;
      }
    } else if (commandText === "/about") {
      responseText = `🤖 <b>About AI-OS Bot</b>

<b>What is AI-OS?</b>
AI-OS is an intelligent validation copilot that helps entrepreneurs validate their startup ideas through evidence-based decision making.

<b>🎯 What This Bot Does:</b>
• Tracks your agent executions
• Provides real-time traces
• Monitors costs and performance
• Delivers usage statistics

<b>🛠️ Technology:</b>
• Built with Next.js & TypeScript
• Powered by Telegram Bot API
• Integrated with Supabase
• Real-time trace capture

<b>📱 Version:</b> 1.0.0
<b>🌐 Platform:</b> ai-hackathon-gray.vercel.app

<b>💡 Support:</b>
Use /help to see all available commands.

Developed with ❤️ for the AI-OS community.`;
    } else {
      // Unknown command - show quick help
      responseText = `❓ <b>Unknown Command</b>

Available commands:
/trace - Last execution trace
/history - Recent runs
/stats - Usage statistics
/help - Full command list

Use /help to see all available commands.`;
      
      // Don't send for every unknown message, only for messages starting with /
      if (!commandText.startsWith("/")) {
        return NextResponse.json({ ok: true });
      }
    }

    // Send response to Telegram
    const sent = await sendTelegramMessage(chatId, responseText, token, {
      parse_mode: "HTML",
      reply_markup: replyMarkup,
    });
    
    if (!sent) {
      console.error("[Telegram Webhook] Failed to send response message");
      // Don't fail the webhook - Telegram will retry
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.error("[Telegram Webhook] Unhandled error:", error);
    
    // Log error details for debugging
    const errorDetails = error instanceof Error 
      ? { message: error.message, stack: error.stack }
      : { error: String(error) };
    console.error("[Telegram Webhook] Error details:", errorDetails);
    
    // Always return 200 to Telegram to prevent retries on our internal errors
    // Telegram will retry 5xx errors, which could cause spam
    return NextResponse.json({ ok: true });
  }
}

// Health check endpoint
export async function GET() {
  const isConfigured = !!process.env.TELEGRAM_BOT_TOKEN;
  
  return NextResponse.json({
    status: "ok",
    service: "telegram-webhook",
    configured: isConfigured,
    version: "1.0.0",
    timestamp: new Date().toISOString(),
  });
}
