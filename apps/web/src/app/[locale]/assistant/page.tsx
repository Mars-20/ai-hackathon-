import Link from "next/link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { ArrowLeft, Brain, ShieldCheck } from "lucide-react";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import LanguageSwitcher from "@/components/LanguageSwitcher";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import AssistantView from "./AssistantView";
import "./assistant.css";

// Server page: auth is enforced by middleware; SSR fetches the first 20
// threads so the client never waits on an empty shell (D9 payload cap).

export async function generateMetadata({ params }: { params: Promise<{ locale: "ar" | "en" }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: "assistant.page" });
  return { title: t("metadataTitle"), description: t("metadataDescription") };
}

export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ integrations?: string }>;
}) {
  const [{ locale }, query] = await Promise.all([params, searchParams]);
  const appLocale = locale as AppLocale;
  let initialThreads: Array<{ id: string; title: string | null; created_at: string }> = [];
  try {
    const supabase = await createServerSupabaseClient();
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      const { data } = (await supabase
        .from("assistant_conversations")
        .select("id,title,updated_at")
        .eq("user_id", user.id)
        .order("updated_at", { ascending: false })
        .limit(20)) as unknown as {
        data: Array<{ id: string; title: string | null; updated_at: string }> | null;
      };
      initialThreads = (data ?? []).map((t) => ({
        id: t.id,
        title: t.title,
        created_at: t.updated_at,
      }));
    }
  } catch {
    // client revalidates on mount; SSR degrades to an empty list
  }
  const tPage = await getTranslations({ locale, namespace: "assistant.page" });

  return (
    <div dir={appLocale === "ar" ? "rtl" : "ltr"} className="min-h-dvh flex flex-col">
      <header className="glass border-b border-white/5 sticky top-0 z-40 safe-top">
        <div className="container-app h-14 flex items-center gap-4">
          <Link href={withLocale("/dashboard", appLocale)} className="flex items-center gap-2 text-slate-400 hover:text-slate-200 transition-colors">
            <ArrowLeft className="w-4 h-4 rtl:rotate-180" />
            <Brain className="w-5 h-5 text-brand-400" />
            <span className="font-bold text-sm">
              {tPage("headerTitle")}
            </span>
          </Link>
          <div className="ms-auto flex items-center gap-3">
            <Link
              href={withLocale("/assistant/team", appLocale)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-300 hover:text-white transition-all border border-white/5"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
              <span>{tPage("teamAuditButton")}</span>
            </Link>
            <Suspense>
              <LanguageSwitcher locale={appLocale} />
            </Suspense>
          </div>
        </div>
      </header>
      <main className="container-app flex-1 py-6">
        <AssistantView initialThreads={initialThreads} initialShowIntegrations={query.integrations === "1"} />
      </main>
    </div>
  );
}
