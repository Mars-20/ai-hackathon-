import { redirect } from "next/navigation";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { getTelegramLink } from "@/lib/telegram/user-mapping";
import { TelegramLinkPanel } from "./telegram-link-panel";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { withLocale } from "@/lib/i18n-path";

export default async function TelegramSettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ telegram_link?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const appLocale = locale === "ar" ? "ar" : "en";
  const t = await getTranslations({ locale, namespace: "telegramSettings" });
  const tShared = await getTranslations({ locale, namespace: "shared.actions" });
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  const returnPath = `/${locale}/settings/telegram${query.telegram_link ? `?telegram_link=${encodeURIComponent(query.telegram_link)}` : ""}`;
  if (!user) redirect(`/${locale}/login?next=${encodeURIComponent(returnPath)}`);

  const link = await getTelegramLink(user.id);
  return (
    <main className="container-app mx-auto max-w-2xl py-6 sm:py-10">
      <Link href={withLocale("/dashboard", appLocale)} className="mb-6 inline-flex min-h-11 items-center text-sm text-slate-400 hover:text-white">{tShared("backToDashboard")}</Link>
      <h1 className="text-3xl font-semibold">
        {t("title")}
      </h1>
      <p className="mt-3 text-muted-foreground">
        {t("description")}
      </p>
      <TelegramLinkPanel
        linkedAt={link?.linked_at ?? null}
        username={link?.telegram_username ?? null}
        botLinkToken={query.telegram_link ?? null}
      />
    </main>
  );
}
