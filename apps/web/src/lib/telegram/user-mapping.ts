// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Telegram User Mapping
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FIX F-036: Map Telegram user IDs to AI-OS user IDs

import { createServiceRoleClient } from "@/lib/supabase/server";

/**
 * Get AI-OS user ID from Telegram user ID
 * Returns null if no mapping exists
 */
export async function getUserIdFromTelegram(telegramUserId: string): Promise<string | null> {
  try {
    const supabase = createServiceRoleClient();
    
    const { data, error } = await supabase
      .from("telegram_user_links")
      .select("user_id")
      .eq("telegram_user_id", telegramUserId)
      .maybeSingle();
    
    if (error) {
      console.error("[Telegram] Error fetching user mapping:", error);
      return null;
    }
    
    // Update last activity timestamp
    if (data?.user_id) {
      void (async () => {
        try {
          const { error: activityError } = await supabase
            .from("telegram_user_links")
            .update({ last_activity_at: new Date().toISOString() })
            .eq("telegram_user_id", telegramUserId);
          if (activityError) {
            console.warn("[Telegram] Failed to update user activity:", activityError);
          }
        } catch (activityError) {
          console.warn("[Telegram] Failed to update user activity:", activityError);
        }
      })();
    }
    
    return data?.user_id || null;
  } catch (error) {
    console.error("[Telegram] Exception in getUserIdFromTelegram:", error);
    return null;
  }
}

/**
 * Link a Telegram user to an AI-OS user
 * Called from /settings/telegram page after user confirms
 */
export async function linkTelegramUser(
  userId: string,
  telegramUserId: string,
  telegramUsername?: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createServiceRoleClient();
    
    // Upsert: if user already has a link, update it
    const { error } = await supabase
      .from("telegram_user_links")
      .upsert(
        {
          user_id: userId,
          telegram_user_id: telegramUserId,
          telegram_username: telegramUsername || null,
          linked_at: new Date().toISOString(),
          last_activity_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
    
    if (error) {
      console.error("[Telegram] Error linking user:", error);
      return { success: false, error: error.message };
    }
    
    return { success: true };
  } catch (error) {
    console.error("[Telegram] Exception in linkTelegramUser:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Unlink a Telegram user from an AI-OS user
 */
export async function unlinkTelegramUser(userId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const supabase = createServiceRoleClient();
    
    const { error } = await supabase
      .from("telegram_user_links")
      .delete()
      .eq("user_id", userId);
    
    if (error) {
      console.error("[Telegram] Error unlinking user:", error);
      return { success: false, error: error.message };
    }
    
    return { success: true };
  } catch (error) {
    console.error("[Telegram] Exception in unlinkTelegramUser:", error);
    return {
      success: false,
      error: error instanceof Error ? error.message : "Unknown error",
    };
  }
}

/**
 * Get Telegram link status for a user
 */
export async function getTelegramLink(userId: string): Promise<{
  linked: boolean;
  telegram_user_id?: string;
  telegram_username?: string;
  linked_at?: string;
} | null> {
  try {
    const supabase = createServiceRoleClient();
    
    const { data, error } = await supabase
      .from("telegram_user_links")
      .select("telegram_user_id, telegram_username, linked_at")
      .eq("user_id", userId)
      .maybeSingle();
    
    if (error) {
      console.error("[Telegram] Error fetching link status:", error);
      return null;
    }
    
    if (!data) {
      return { linked: false };
    }
    
    return {
      linked: true,
      telegram_user_id: data.telegram_user_id,
      telegram_username: data.telegram_username || undefined,
      linked_at: data.linked_at,
    };
  } catch (error) {
    console.error("[Telegram] Exception in getTelegramLink:", error);
    return null;
  }
}
