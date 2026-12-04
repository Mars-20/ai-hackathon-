import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { TelegramLinkPanel } from "./telegram-link-panel";

export default async function TelegramSettingsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect(`/${locale}/login`);

  const { data: link } = await supabase
    .from("telegram_user_links")
    .select("telegram_username,linked_at")
    .eq("user_id", user.id)
    .maybeSingle();

  return (
    <main className="mx-auto max-w-2xl p-6 sm:p-10">
      <h1 className="text-3xl font-semibold">{locale === "ar" ? "ربط تيليجرام" : "Connect Telegram"}</h1>
      <p className="mt-3 text-muted-foreground">
        {locale === "ar"
          ? "اربط حسابك بأمان لإدارة مساحة العمل والشركة واستخدام مساعد المنصة من المحادثة."
          : "Securely connect your account to manage your workspace and company through the platform assistant."}
      </p>
      <TelegramLinkPanel locale={locale} linkedAt={link?.linked_at ?? null} username={link?.telegram_username ?? null} />
    </main>
  );
}
