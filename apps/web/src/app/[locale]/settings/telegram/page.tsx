import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getTelegramLink } from "@/lib/telegram/user-mapping";
import { TelegramLinkPanel } from "./telegram-link-panel";

export default async function TelegramSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ telegram_link?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  const returnPath = `/${locale}/settings/telegram${query.telegram_link ? `?telegram_link=${encodeURIComponent(query.telegram_link)}` : ""}`;
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(returnPath)}`);

  const link = await getTelegramLink(user.id);
  return (
    <main className="mx-auto max-w-2xl p-6 sm:p-10">
      <h1 className="text-3xl font-semibold">
        {locale === "ar" ? "ربط تيليجرام" : "Connect Telegram"}
      </h1>
      <p className="mt-3 text-muted-foreground">
        {locale === "ar"
          ? "اربط حسابك بأمان لاستخدام بوت AI-OS ومتابعة تشغيل الوكلاء."
          : "Securely connect your Telegram account to use the AI-OS bot and follow agent runs."}
      </p>
      <TelegramLinkPanel
        locale={locale}
        linkedAt={link?.linked_at ?? null}
        username={link?.telegram_username ?? null}
        botLinkToken={query.telegram_link ?? null}
      />
    </main>
  );
}
