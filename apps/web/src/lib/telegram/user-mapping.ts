// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Telegram User Mapping
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// FIX F-036: Map Telegram user IDs to AI-OS user IDs

import { createServiceRoleClient } from "@/lib/supabase/server";

export interface TelegramLinkState {
  user_id: string;
  telegram_user_id: string;
  telegram_username: string | null;
  workspace_id: string | null;
  startup_id: string | null;
  assistant_conversation_id: string | null;
}

export async function getTelegramLinkState(telegramUserId: string): Promise<TelegramLinkState | null> {
  if (!/^\d{1,20}$/.test(telegramUserId)) return null;
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from("telegram_user_links")
    .select("user_id,telegram_user_id,telegram_username,workspace_id,startup_id,assistant_conversation_id")
    .eq("telegram_user_id", telegramUserId)
    .maybeSingle();
  if (error) {
    console.error("[Telegram] Unable to read account link state", { code: error.code });
    return null;
  }
  return (data as TelegramLinkState | null) ?? null;
}

export async function consumeTelegramLinkToken(
  tokenHash: string,
  telegramUserId: string,
  telegramUsername?: string
): Promise<string | null> {
  if (!/^[a-f0-9]{64}$/.test(tokenHash) || !/^\d{1,20}$/.test(telegramUserId)) return null;
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase.rpc("consume_telegram_link_token", {
    p_token_hash: tokenHash,
    p_telegram_user_id: telegramUserId,
    p_telegram_username: telegramUsername?.slice(0, 64) ?? null,
  });
  if (error) {
    console.error("[Telegram] Link token redemption failed", { code: error.code });
    return null;
  }
  return typeof data === "string" ? data : null;
}

export async function updateTelegramSelection(
  telegramUserId: string,
  userId: string,
  patch: { workspace_id?: string | null; startup_id?: string | null; assistant_conversation_id?: string | null }
): Promise<boolean> {
  const supabase = createServiceRoleClient();
  const { data, error } = await supabase
    .from("telegram_user_links")
    .update(patch)
    .eq("telegram_user_id", telegramUserId)
    .eq("user_id", userId)
    .select("telegram_user_id")
    .maybeSingle();
  if (error || !data) {
    console.error("[Telegram] Unable to update bot selection", { code: error?.code ?? "LINK_NOT_FOUND" });
    return false;
  }
  return true;
}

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
