import "server-only";
import { createHash, randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  handleAssistantPost,
  handleToolAction,
  markServiceRoleClient,
  resolveEntitlementFor,
  type AssistantHttpContext,
} from "@/lib/assistant/http";
import { isAssistantOpen } from "@/lib/assistant/gate";
import { createPlatformAgentDelegate } from "@/lib/assistant/agent-delegation";
import { getDailyQuota } from "@/lib/assistant/quota";
import { getAssistantImprovementRecorder, getAssistantSessionContextLoader } from "@/lib/assistant/runtime";
import { createServiceRoleClient } from "@/lib/supabase/server";
import {
  consumeTelegramLinkToken,
  getTelegramLinkState,
  updateTelegramSelection,
  unlinkTelegramUser,
} from "@/lib/telegram/user-mapping";

type Keyboard = { inline_keyboard: Array<Array<{ text: string; callback_data: string }>> };
type TelegramEnvelope = {
  update_id: number;
  message?: { chat?: { id?: number; type?: string }; from?: { id?: number; username?: string; first_name?: string; language_code?: string }; text?: string };
  callback_query?: {
    id: string;
    from: { id: number; username?: string };
    data?: string;
    message?: { chat?: { id?: number; type?: string } };
  };
};

async function send(chatId: number, token: string, text: string, replyMarkup?: Keyboard): Promise<void> {
  const body = { chat_id: chatId, text: text.slice(0, 4000), ...(replyMarkup ? { reply_markup: replyMarkup } : {}) };
  const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) console.error("[Telegram] sendMessage rejected", { status: response.status });
}

async function answerCallback(token: string, callbackId: string, text?: string): Promise<void> {
  await fetch(`https://api.telegram.org/bot${token}/answerCallbackQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ callback_query_id: callbackId, ...(text ? { text: text.slice(0, 180) } : {}) }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
}

function keyboard(rows: Array<Array<{ text: string; callback_data: string }>>): Keyboard {
  return { inline_keyboard: rows };
}

function updateUuid(updateId: number): string {
  const suffix = Math.max(0, Math.trunc(updateId)).toString(16).slice(-12).padStart(12, "0");
  return `00000000-0000-4000-8000-${suffix}`;
}

async function listWorkspaces(admin: SupabaseClient, userId: string) {
  const { data: memberships, error } = await admin
    .from("workspace_members")
    .select("workspace_id,role")
    .eq("user_id", userId)
    .limit(50);
  if (error) throw error;
  const ids = [...new Set((memberships ?? []).map((m) => m.workspace_id).filter((id): id is string => typeof id === "string"))];
  if (ids.length === 0) return [];
  const { data: workspaces, error: workspacesError } = await admin
    .from("workspaces")
    .select("id,name")
    .in("id", ids)
    .limit(50);
  if (workspacesError) throw workspacesError;
  return (workspaces ?? []).map((workspace) => ({
    id: workspace.id as string,
    name: workspace.name as string,
    role: memberships?.find((membership) => membership.workspace_id === workspace.id)?.role ?? "member",
  }));
}

async function listCompanies(admin: SupabaseClient, userId: string, workspaceId: string) {
  const { data: membership } = await admin
    .from("workspace_members")
    .select("workspace_id")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership) return null;
  const { data, error } = await admin
    .from("startups")
    .select("id,name,stage")
    .eq("workspace_id", workspaceId)
    .order("created_at", { ascending: false })
    .limit(50);
  if (error) throw error;
  return data ?? [];
}

async function workspacePicker(admin: SupabaseClient, userId: string, chatId: number, token: string) {
  const workspaces = await listWorkspaces(admin, userId);
  if (!workspaces.length) {
    await send(chatId, token, "لم نعثر على مساحة عمل مرتبطة بحسابك. أنشئ مساحة العمل من المنصة ثم أعد المحاولة.\nNo workspace is linked to your account yet. Create one in the platform, then try again.");
    return;
  }
  const rows = workspaces.map((workspace) => [{
    text: `${workspace.name} · ${workspace.role}`.slice(0, 60),
    callback_data: `ws:${workspace.id}`,
  }]);
  await send(chatId, token, "اختر مساحة العمل التي تريد إدارتها / Choose a workspace:", keyboard(rows));
}

async function companyPicker(admin: SupabaseClient, userId: string, workspaceId: string, chatId: number, token: string) {
  const companies = await listCompanies(admin, userId, workspaceId);
  if (companies === null) {
    await send(chatId, token, "تعذر التحقق من عضويتك في مساحة العمل. استخدم /workspace لاختيار مساحة تملك صلاحية الوصول إليها.");
    return;
  }
  const rows = companies.map((company) => [{
    text: `${company.name} · ${company.stage ?? "idea"}`.slice(0, 60),
    callback_data: `co:${company.id}`,
  }]);
  rows.push([{ text: "كل شركات مساحة العمل / All companies", callback_data: "co:all" }]);
  if (companies.length === 0) {
    await send(chatId, token, "مساحة العمل لا تحتوي على شركة بعد. أنشئ الشركة من المنصة أولاً، ثم أرسل /company.");
  } else {
    await send(chatId, token, "اختر الشركة التي تريد التركيز عليها / Choose a company:", keyboard(rows));
  }
}

async function assistantContext(userId: string, workspaceId: string, startupId: string | null): Promise<AssistantHttpContext> {
  if (!isAssistantOpen()) throw new Error("ASSISTANT_CLOSED");
  const admin = markServiceRoleClient(createServiceRoleClient());
  const { data: membership } = await admin
    .from("workspace_members")
    .select("workspace_id")
    .eq("workspace_id", workspaceId)
    .eq("user_id", userId)
    .maybeSingle();
  if (!membership) throw new Error("WORKSPACE_FORBIDDEN");
  if (startupId) {
    const { data: company } = await admin.from("startups").select("id").eq("id", startupId).eq("workspace_id", workspaceId).maybeSingle();
    if (!company) startupId = null;
  }
  const entitlement = await resolveEntitlementFor(admin, userId);
  return {
    userId,
    workspaceId,
    startupId,
    // Telegram has no browser JWT. All assistant DAL reads retain explicit
    // user and workspace predicates; the selected workspace is separately
    // revalidated against workspace_members before this context is created.
    db: admin,
    admin,
    entitlement,
    quotaMax: getDailyQuota(),
    cookieLocale: "ar",
    loadSessionContext: getAssistantSessionContextLoader(),
    improvement: getAssistantImprovementRecorder(),
    delegateAgent: createPlatformAgentDelegate({}),
  };
}

function parseEvents(responseText: string) {
  const events: Array<Record<string, unknown>> = [];
  for (const block of responseText.split(/\r?\n\r?\n/)) {
    const line = block.split(/\r?\n/).find((part) => part.startsWith("data: "));
    if (!line) continue;
    try {
      const event = JSON.parse(line.slice(6));
      if (event && typeof event === "object") events.push(event as Record<string, unknown>);
    } catch { /* Ignore malformed stream chunks; valid assistant events still render. */ }
  }
  return events;
}

async function handleAssistantMessage(
  admin: SupabaseClient,
  state: NonNullable<Awaited<ReturnType<typeof getTelegramLinkState>>>,
  updateId: number,
  chatId: number,
  text: string,
  token: string,
) {
  const memberships = await listWorkspaces(admin, state.user_id);
  if (!state.workspace_id || !memberships.some((workspace) => workspace.id === state.workspace_id)) {
    await workspacePicker(admin, state.user_id, chatId, token);
    return;
  }
  let ctx: AssistantHttpContext;
  try {
    let startupId: string | null = null;
    if (state.startup_id) {
      const { data: startup } = await admin.from("startups").select("id").eq("id", state.startup_id).eq("workspace_id", state.workspace_id).maybeSingle();
      startupId = startup?.id ?? null;
      if (!startupId) await updateTelegramSelection(state.telegram_user_id, state.user_id, { startup_id: null });
    }
    ctx = await assistantContext(state.user_id, state.workspace_id, startupId);
  } catch (error) {
    if (error instanceof Error && error.message === "ASSISTANT_CLOSED") {
      await send(chatId, token, "مساعد المحادثة غير متاح حالياً. يمكنك استخدام أوامر /workspace و/company لإدارة السياق.");
      return;
    }
    throw error;
  }
  const response = await handleAssistantPost(ctx, {
    ...(state.assistant_conversation_id ? { conversation_id: state.assistant_conversation_id } : {}),
    client_message_id: updateUuid(updateId),
    message: text,
    locale: "ar",
  });
  const body = await response.text();
  if (!response.ok || !response.headers.get("content-type")?.includes("text/event-stream")) {
    let message = "تعذر تنفيذ الطلب الآن. حاول مجدداً بعد قليل.";
    try {
      const result = JSON.parse(body) as { error?: string; code?: string };
      if (result.code === "ASSISTANT_QUOTA_EXHAUSTED") message = "انتهت حصة المساعد اليومية. حاول غداً أو راجع الخطط من المنصة.";
      else if (result.code === "SUBSCRIPTION_REQUIRED" || result.code === "TRIAL_CONSUMED") message = "هذا الإجراء يتطلب خطة نشطة. راجع الخطط من المنصة.";
      else if (result.code === "RATE_LIMITED") message = "وصلت إلى حد الطلبات السريع. انتظر قليلاً ثم أعد المحاولة.";
      else if (result.error) message = result.error.slice(0, 500);
    } catch { /* Keep safe fallback. */ }
    await send(chatId, token, message);
    return;
  }
  const events = parseEvents(body);
  const chunks = events.filter((event) => event.type === "token" && typeof event.text === "string").map((event) => event.text as string);
  const toolEvents = events.filter((event) => event.type === "tool");
  const done = [...events].reverse().find((event) => event.type === "done");
  const conversationId = done?.conversation_id;
  if (typeof conversationId === "string" && conversationId !== state.assistant_conversation_id) {
    await updateTelegramSelection(state.telegram_user_id, state.user_id, { assistant_conversation_id: conversationId });
  }
  let reply = chunks.join("").trim();
  const confirmRows = toolEvents.filter((event) => event.needs_confirm === true && typeof event.message_id === "string");
  const toolSummaries = toolEvents.map((event) => {
    const summary = typeof event.result_summary === "string" ? event.result_summary : "اكتمل تنفيذ الأداة.";
    return `${event.needs_confirm === true ? "⏳ يتطلب تأكيدك: " : "🧰 "}${summary}`;
  });
  if (toolSummaries.length) reply = [reply, ...toolSummaries].filter(Boolean).join("\n\n");
  if (!reply) reply = "تم استلام الطلب، لكن لم يصل رد نصي. أرسل /newchat لبدء محادثة جديدة.";
  const confirmKeyboard = confirmRows.length
    ? keyboard(confirmRows.slice(0, 3).map((event) => [{ text: "تأكيد الإجراء", callback_data: `ta:${event.message_id}` }]))
    : undefined;
  await send(chatId, token, reply, confirmKeyboard);
}

async function confirmToolAction(state: NonNullable<Awaited<ReturnType<typeof getTelegramLinkState>>>, messageId: string, chatId: number, token: string) {
  if (!state.workspace_id || !/^[0-9a-f-]{36}$/i.test(messageId)) {
    await send(chatId, token, "الإجراء غير صالح أو لا توجد مساحة عمل محددة.");
    return;
  }
  const ctx = await assistantContext(state.user_id, state.workspace_id, state.startup_id);
  const { data: proposed } = await ctx.admin
    .from("assistant_messages")
    .select("tool_args,conversation_id")
    .eq("id", messageId)
    .maybeSingle();
  if (!proposed) { await send(chatId, token, "الإجراء غير موجود أو انتهت صلاحيته."); return; }
  const { data: conversation } = await ctx.admin.from("assistant_conversations")
    .select("workspace_id,startup_id")
    .eq("id", proposed.conversation_id)
    .eq("user_id", state.user_id)
    .maybeSingle();
  if (!conversation || conversation.workspace_id !== state.workspace_id || (conversation.startup_id ?? null) !== (state.startup_id ?? null)) {
    await send(chatId, token, "رفضت التأكيد لأن مساحة العمل أو الشركة تغيّرت منذ إنشاء الاقتراح. أرسل الطلب من جديد في السياق الحالي.");
    return;
  }
  const args = (proposed?.tool_args ?? {}) as Record<string, unknown>;
  const startupIds = [args.startup_id, ...(Array.isArray(args.startup_ids) ? args.startup_ids : [])]
    .filter((id): id is string => typeof id === "string");
  if (startupIds.length && (state.startup_id && startupIds.some((id) => id !== state.startup_id))) {
    await send(chatId, token, "تم رفض التأكيد لأن الإجراء لا يطابق الشركة المختارة.");
    return;
  }
  if (startupIds.length) {
    const { data: companies, error } = await ctx.admin.from("startups").select("id")
      .eq("workspace_id", state.workspace_id).in("id", [...new Set(startupIds)]);
    if (error || (companies?.length ?? 0) !== new Set(startupIds).size) {
      await send(chatId, token, "تم رفض التأكيد لأن الشركة لم تعد ضمن مساحة العمل المختارة.");
      return;
    }
  }
  if (typeof args.experiment_id === "string") {
    const { data: experiment } = await ctx.admin.from("experiments").select("workspace_id")
      .eq("id", args.experiment_id).maybeSingle();
    if (experiment?.workspace_id !== state.workspace_id) {
      await send(chatId, token, "تم رفض التأكيد لأن التجربة ليست ضمن مساحة العمل المختارة.");
      return;
    }
  }
  const response = await handleToolAction(ctx, { action: "confirm", message_id: messageId });
  const body = await response.json().catch(() => ({})) as {
    card?: { result_summary?: string };
    result_summary?: string;
    error?: string;
  };
  await send(chatId, token, body.card?.result_summary ?? body.result_summary ?? body.error ?? "تمت معالجة التأكيد.");
}

export async function routePlatformTelegramUpdate(update: TelegramEnvelope, token: string): Promise<boolean> {
  const message = update.message;
  const callback = update.callback_query;
  const chat = message?.chat ?? callback?.message?.chat;
  const chatId = chat?.id;
  const telegramUserId = String(message?.from?.id ?? callback?.from.id ?? "");
  if (typeof chatId !== "number" || !telegramUserId) return true;
  if (chat?.type && chat.type !== "private") {
    if (callback) await answerCallback(token, callback.id, "استخدم البوت في محادثة خاصة لحماية بيانات مساحة العمل.");
    else if (message?.text?.startsWith("/")) await send(chatId, token, "لأمان البيانات، استخدم البوت في محادثة خاصة فقط.");
    return true;
  }

  const admin = createServiceRoleClient();
  if (callback) {
    await answerCallback(token, callback.id);
    const data = callback.data ?? "";
    const state = await getTelegramLinkState(telegramUserId);
    if (!state) {
      await send(chatId, token, "اربط حسابك من المنصة أولاً عبر /link.");
      return true;
    }
    if (data.startsWith("ws:")) {
      const workspaceId = data.slice(3);
      const membership = await admin.from("workspace_members").select("workspace_id").eq("workspace_id", workspaceId).eq("user_id", state.user_id).maybeSingle();
      if (!membership.data) { await send(chatId, token, "لا تملك صلاحية الوصول إلى مساحة العمل هذه."); return true; }
      const saved = await updateTelegramSelection(telegramUserId, state.user_id, {
        workspace_id: workspaceId,
        startup_id: null,
        assistant_conversation_id: null,
      });
      if (!saved) {
        await send(chatId, token, "تعذر حفظ مساحة العمل المختارة. حاول مرة أخرى.");
        return true;
      }
      await companyPicker(admin, state.user_id, workspaceId, chatId, token);
      return true;
    }
    if (data.startsWith("co:")) {
      if (!state.workspace_id) { await workspacePicker(admin, state.user_id, chatId, token); return true; }
      const startupId = data.slice(3);
      if (startupId !== "all") {
        const { data: company } = await admin.from("startups").select("id").eq("id", startupId).eq("workspace_id", state.workspace_id).maybeSingle();
        if (!company) { await send(chatId, token, "الشركة غير موجودة في مساحة العمل الحالية."); return true; }
      }
      const saved = await updateTelegramSelection(telegramUserId, state.user_id, {
        startup_id: startupId === "all" ? null : startupId,
        assistant_conversation_id: null,
      });
      if (!saved) {
        await send(chatId, token, "تعذر حفظ اختيار الشركة. حاول مرة أخرى.");
        return true;
      }
      await send(chatId, token, startupId === "all" ? "تم ضبط سياق البوت على جميع شركات مساحة العمل." : "تم اختيار الشركة. أرسل طلبك أو التحديث الذي تريد تنفيذه.");
      return true;
    }
    if (data.startsWith("ta:")) {
      try {
        await confirmToolAction(state, data.slice(3), chatId, token);
      } catch (error) {
        console.error("[Telegram] Action confirmation failed", error instanceof Error ? error.name : "unknown");
        await send(chatId, token, "تعذر تأكيد الإجراء الآن. لم أتمكن من التحقق من نتيجته؛ راجع مساحة العمل قبل إعادة المحاولة.");
      }
      return true;
    }
    return true;
  }

  const rawText = message?.text?.trim();
  if (!rawText) return false;
  const [command, ...args] = rawText.split(/\s+/);
  const commandName = command.split("@")[0].toLowerCase();
  const telegramUsername = message?.from?.username;
  if (commandName === "/start") {
    const startToken = args[0];
    if (startToken) {
      const tokenHash = createHash("sha256").update(startToken).digest("hex");
      const userId = await consumeTelegramLinkToken(tokenHash, telegramUserId, telegramUsername);
      if (!userId) await send(chatId, token, "رابط الربط غير صالح أو منتهي. أنشئ رابطاً جديداً من إعدادات تيليجرام في المنصة.");
      else {
        await send(chatId, token, "تم ربط الحساب بنجاح. اختر مساحة العمل لبدء الإدارة.");
        await workspacePicker(admin, userId, chatId, token);
      }
    } else {
      const state = await getTelegramLinkState(telegramUserId);
      await send(chatId, token, state
        ? "مرحباً بك في مساعد AI-OS. أرسل رسالة لإدارة مساحة العمل أو استخدم /workspace و/company.\n/help لعرض الأوامر."
        : "مرحباً بك في AI-OS. اربط حسابك أولاً باستخدام /link لبدء إدارة مساحة العمل والشركة.");
    }
    return true;
  }
  if (["/link", "/workspace", "/workspaces", "/company", "/newchat", "/unlink"].includes(commandName)) {
    if (commandName === "/link") {
      const rawLinkToken = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(rawLinkToken).digest("hex");
      const expiresAt = new Date(Date.now() + 15 * 60 * 1000).toISOString();
      await admin.from("telegram_platform_link_tokens").delete().eq("telegram_user_id", telegramUserId);
      await admin.from("telegram_platform_link_tokens").delete().lt("expires_at", new Date().toISOString());
      const { error } = await admin.from("telegram_platform_link_tokens").insert({
        token_hash: tokenHash,
        telegram_user_id: telegramUserId,
        telegram_username: telegramUsername ?? null,
        expires_at: expiresAt,
      });
      if (error) {
        console.error("[Telegram] Could not create platform link token", { code: error.code });
        await send(chatId, token, "تعذر إنشاء رابط الربط الآن. حاول مرة أخرى بعد قليل.");
        return true;
      }
      const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://validation-copilot.vercel.app";
      const locale = message?.from?.language_code?.toLowerCase().startsWith("ar") ? "ar" : "en";
      const linkUrl = new URL(`/${locale}/settings/telegram`, appUrl);
      linkUrl.searchParams.set("telegram_link", rawLinkToken);
      await send(chatId, token, `🔗 ربط حساب AI-OS\n\nافتح الرابط الآمن وأكّد الربط بعد تسجيل الدخول. تنتهي صلاحيته خلال 15 دقيقة:\n${linkUrl.toString()}`);
      return true;
    }
    const state = await getTelegramLinkState(telegramUserId);
    if (!state) { await send(chatId, token, "حسابك غير مرتبط. استخدم /link لفتح صفحة الربط الآمن."); return true; }
    if (commandName === "/unlink") {
      const result = await unlinkTelegramUser(state.user_id);
      await send(chatId, token, result.success ? "تم فصل حساب تيليجرام عن المنصة." : "تعذر فصل الحساب الآن.");
      return true;
    }
    if (commandName === "/workspace" || commandName === "/workspaces") {
      await workspacePicker(admin, state.user_id, chatId, token);
      return true;
    }
    if (commandName === "/company") {
      if (!state.workspace_id) await workspacePicker(admin, state.user_id, chatId, token);
      else await companyPicker(admin, state.user_id, state.workspace_id, chatId, token);
      return true;
    }
    const result = await updateTelegramSelection(telegramUserId, state.user_id, { assistant_conversation_id: null });
    await send(chatId, token, result ? "بدأنا محادثة جديدة. ما الذي تريد إنجازه؟" : "تعذر بدء محادثة جديدة الآن.");
    return true;
  }
  if (commandName === "/update") {
    const state = await getTelegramLinkState(telegramUserId);
    if (!state) { await send(chatId, token, "اربط حسابك أولاً عبر /link."); return true; }
    if (!state.workspace_id || !state.startup_id) {
      await send(chatId, token, "اختر مساحة العمل والشركة أولاً عبر /workspace ثم /company.");
      return true;
    }
    const updateMatch = rawText.match(/^\/update(?:@[A-Za-z0-9_]+)?\s+(name|one_liner|domain|target_customer|business_model)\s+([\s\S]+)$/i);
    if (!updateMatch) {
      await send(chatId, token, "الصيغة: /update <name|one_liner|domain|target_customer|business_model> <القيمة>\nمثال: /update one_liner منصة تساعد الشركات على النمو. أرسل تحديث المرحلة بصيغة رسالة عادية لتحليله بأمان.");
      return true;
    }
    const field = updateMatch[1].toLowerCase();
    const value = updateMatch[2].trim();
    const limits: Record<string, number> = { name: 120, one_liner: 280, domain: 80, target_customer: 300, business_model: 120 };
    if (!value || value.length > limits[field]) {
      await send(chatId, token, `القيمة غير صالحة للحقل ${field}. الحد الأقصى ${limits[field]} حرف.`);
      return true;
    }
    const { data: membership } = await admin.from("workspace_members").select("role")
      .eq("workspace_id", state.workspace_id).eq("user_id", state.user_id).maybeSingle();
    const { data: company } = await admin.from("startups").select("id,owner_id")
      .eq("id", state.startup_id).eq("workspace_id", state.workspace_id).maybeSingle();
    if (!membership || !company || (!["owner", "admin"].includes(membership.role) && company.owner_id !== state.user_id)) {
      await send(chatId, token, "ليس لديك صلاحية تعديل بيانات هذه الشركة.");
      return true;
    }
    const { data: updated, error } = await admin.from("startups")
      .update({ [field]: value })
      .eq("id", state.startup_id)
      .eq("workspace_id", state.workspace_id)
      .select("id")
      .maybeSingle();
    if (error || !updated) await send(chatId, token, "تعذر حفظ التحديث. تحقق من اتصال المنصة وحاول مجدداً.");
    else await send(chatId, token, `تم تحديث ${field} للشركة المختارة.`);
    return true;
  }
  if (commandName === "/help") {
    await send(chatId, token, "أوامر مساعد AI-OS:\n/workspace اختيار مساحة عمل · /company اختيار الشركة · /update تحديث بيانات الشركة · /newchat محادثة جديدة · /link ربط الحساب · /unlink فصل الحساب · /trace آخر تنفيذ · /history سجل التنفيذ · /stats الإحصاءات\n\nأرسل أي تحديث أو سؤال برسالة عادية لتحليله في سياق مساحة العمل والشركة المختارتين. سيطلب البوت تأكيدك قبل الإجراءات التي تغيّر البيانات أو تشغّل وكيلاً متخصصاً.");
    return true;
  }

  // Existing trace and monitoring commands remain available through the
  // legacy handler; all ordinary private messages go through the platform
  // assistant after account and workspace authorization.
  if (rawText.startsWith("/")) return false;
  const state = await getTelegramLinkState(telegramUserId);
  if (!state) {
    await send(chatId, token, "اربط حسابك أولاً من صفحة الإعدادات: " + `${process.env.NEXT_PUBLIC_APP_URL || "https://validation-copilot.vercel.app"}/ar/settings/telegram`);
    return true;
  }
  try {
    await handleAssistantMessage(admin, state, update.update_id, chatId, rawText, token);
  } catch (error) {
    if (error instanceof Error && error.message === "ASSISTANT_CLOSED") await send(chatId, token, "مساعد المحادثة غير متاح حالياً.");
    else {
      console.error("[Telegram] Platform request failed", error instanceof Error ? error.name : "unknown");
      await send(chatId, token, "حدث خطأ أثناء معالجة الطلب. حاول مجدداً بعد قليل.");
    }
  }
  return true;
}
