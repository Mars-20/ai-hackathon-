/**
 * Skills Management Page
 * 
 * Admin-only page for enabling/disabling skill packs per workspace.
 * Shows all available skills with toggle controls.
 */

import { createServerSupabaseClient } from "@/lib/supabase/server";
import { redirect } from "next/navigation";
import { SkillsManagementClient } from "./skills-client";
import { getWorkspaceSkills } from "@/lib/skill-registry";
import { resolveEffectiveWorkspaceId } from "@/lib/agent-workspace";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { withLocale } from "@/lib/i18n-path";

export const metadata = {
  title: "Skills Management | AI-OS",
  description: "Enable or disable skill packs for your workspace",
};

export default async function SkillsManagementPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  const appLocale = locale === "ar" ? "ar" : "en";
  const t = await getTranslations({ locale, namespace: "shared.actions" });
  const tSkills = await getTranslations({ locale, namespace: "skillsManagement" });
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();

  if (!user) {
    redirect(`/${locale}/login`);
  }

  // Resolve workspace
  const workspaceId = await resolveEffectiveWorkspaceId(supabase, user.id, "");
  if (!workspaceId) {
    return (
      <main className="container-app max-w-3xl mx-auto py-6 sm:py-8">
        <Link href={withLocale("/dashboard", appLocale)} className="mb-6 inline-flex min-h-11 items-center text-sm text-slate-400 hover:text-white">{t("backToDashboard")}</Link>
        <section className="glass rounded-2xl border border-white/10 p-6 sm:p-8">
          <h1 className="text-2xl font-bold text-white mb-3">{tSkills("noWorkspaceTitle")}</h1>
          <p className="text-slate-400">{tSkills("noWorkspaceDescription")}</p>
        </section>
      </main>
    );
  }

  // Check if user is admin/owner
  const { data: membership } = await supabase
    .from("workspace_members")
    .select("role")
    .eq("workspace_id", workspaceId)
    .eq("user_id", user.id)
    .single();

  if (!membership || !["owner", "admin"].includes(membership.role)) {
    return (
      <main className="container-app max-w-3xl mx-auto py-6 sm:py-8">
        <Link href={withLocale("/dashboard", appLocale)} className="mb-6 inline-flex min-h-11 items-center text-sm text-slate-400 hover:text-white">{t("backToDashboard")}</Link>
        <section className="glass rounded-2xl border border-white/10 p-6 sm:p-8">
          <h1 className="text-2xl font-bold text-white mb-3">{tSkills("accessDeniedTitle")}</h1>
          <p className="text-slate-400">{tSkills("accessDeniedDescription")}</p>
        </section>
      </main>
    );
  }

  // Get currently enabled skills
  const enabledSkills = await getWorkspaceSkills(workspaceId);

  return (
    <div className="container-app max-w-6xl mx-auto py-6 sm:py-8">
      <Link href={withLocale("/dashboard", appLocale)} className="mb-6 inline-flex min-h-11 items-center text-sm text-slate-400 hover:text-white">{t("backToDashboard")}</Link>
      <SkillsManagementClient
        locale={locale}
        workspaceId={workspaceId}
        userId={user.id}
        initialEnabledSkills={enabledSkills.map((s) => s.skillName)}
      />
    </div>
  );
}
