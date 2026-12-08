import { z } from "zod";
import { getOrFeatureFlags } from "@/lib/or/feature-flags";
import { OrWorkspaceView } from "@/components/or/OrWorkspaceView";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { withLocale } from "@/lib/i18n-path";

export default async function OrPage(props: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ workspaceId?: string }>;
}) {
  const { locale } = await props.params;
  const { workspaceId } = await props.searchParams;
  const t = await getTranslations({ locale, namespace: "shared.actions" });
  const flags = getOrFeatureFlags();
  const anyEnabled = flags.allocation_lp || flags.portfolio_mip || flags.mcda_wsm;
  const normalizedLocale = locale === "ar" ? "ar" : "en";

  let authorizedWorkspaceId = "";
  let hasWorkspaceAccess = false;
  if (anyEnabled && workspaceId && z.uuid().safeParse(workspaceId).success) {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (!error && user) {
      const { data: member } = await supabase
        .from("workspace_members")
        .select("role")
        .eq("workspace_id", workspaceId)
        .eq("user_id", user.id)
        .maybeSingle();
      if (member?.role) {
        authorizedWorkspaceId = workspaceId;
        hasWorkspaceAccess = true;
      }
    }
  }

  return (
    <main className="container-app mx-auto max-w-4xl py-8">
      <Link href={withLocale("/dashboard", normalizedLocale)} className="mb-6 inline-flex min-h-11 items-center gap-2 rounded-lg text-sm text-slate-400 transition-colors hover:text-slate-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400">
        {t("backToDashboard")}
      </Link>
      <OrWorkspaceView
        enabled={anyEnabled && hasWorkspaceAccess}
        workspaceId={authorizedWorkspaceId}
        locale={normalizedLocale}
      />
    </main>
  );
}
