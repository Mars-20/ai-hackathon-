"use client";

/**
 * Skills Management Client Component
 * 
 * Interactive UI for enabling/disabling skill packs with optimistic updates.
 */

import { useState } from "react";
import { useTranslations } from "next-intl";
import { SKILL_PACKS } from "../../../../../../../packages/tools/src/skill-activation";
import type { SkillMetadata } from "../../../../../../../packages/tools/src/skill-activation";

interface SkillsManagementClientProps {
  locale: string;
  workspaceId: string;
  userId: string;
  initialEnabledSkills: string[];
}

export function SkillsManagementClient({
  locale,
  workspaceId,
  userId,
  initialEnabledSkills,
}: SkillsManagementClientProps) {
  const t = useTranslations("skillsManagement");
  const isArabic = locale === "ar";
  const [enabledSkills, setEnabledSkills] = useState<Set<string>>(
    new Set(initialEnabledSkills)
  );
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const handleToggle = async (skillName: string, currentlyEnabled: boolean) => {
    // Optimistic update
    const newEnabled = new Set(enabledSkills);
    if (currentlyEnabled) {
      newEnabled.delete(skillName);
    } else {
      newEnabled.add(skillName);
    }
    setEnabledSkills(newEnabled);
    setLoading((prev) => new Set(prev).add(skillName));
    setError(null);

    try {
      const response = await fetch("/api/skills/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId,
          skillName,
          enabled: !currentlyEnabled,
          userId,
        }),
      });

      const data = await response.json();

      if (!response.ok || !data.success) {
        // Revert on error
        setEnabledSkills(new Set(initialEnabledSkills));
        setError(data.error || t("updateFailed"));
      }
    } catch (err) {
      // Revert on exception
      setEnabledSkills(new Set(initialEnabledSkills));
      setError(t("networkError"));
      console.error("Toggle skill error:", err);
    } finally {
      setLoading((prev) => {
        const next = new Set(prev);
        next.delete(skillName);
        return next;
      });
    }
  };

  return (
    <div>
      <div className="mb-8">
        <h1 className="text-3xl font-bold mb-2">
          {t("title")}
        </h1>
        <p className="text-slate-400">
          {t("description")}
        </p>
      </div>

      {error && (
        <div role="alert" aria-live="assertive" className="mb-4 p-4 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-200">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {SKILL_PACKS.map((skill: SkillMetadata) => {
          const isEnabled = enabledSkills.has(skill.skillName);
          const isLoading = loading.has(skill.skillName);

          return (
            <div
              key={skill.skillName}
              className={`
                p-5 sm:p-6 border rounded-2xl transition-colors
                ${isEnabled ? "border-brand-400/40 bg-brand-500/10" : "border-white/10 bg-white/[0.03]"}
                ${isLoading ? "opacity-50" : ""}
              `}
            >
              <div className="flex items-start justify-between gap-4 mb-4">
                <div className="flex-1 min-w-0">
                  <h3 className="text-lg sm:text-xl font-semibold text-slate-100 mb-1 break-words">
                    {isArabic ? skill.displayNameAr : skill.displayNameEn}
                  </h3>
                  <p className="text-sm text-slate-400 leading-6">
                    {isArabic ? skill.descriptionAr : skill.descriptionEn}
                  </p>
                </div>
                <button
                  onClick={() => handleToggle(skill.skillName, isEnabled)}
                  disabled={isLoading}
                  type="button"
                  className={`
                    inline-flex h-11 w-14 shrink-0 items-center justify-center rounded-xl
                    transition-colors focus:outline-none focus:ring-2 focus:ring-brand-400 focus:ring-offset-2 focus:ring-offset-slate-950
                    ${isLoading ? "cursor-not-allowed" : "cursor-pointer"}
                  `}
                  role="switch"
                  aria-checked={isEnabled}
                  aria-label={
                    isEnabled
                    ? t("disable", { name: locale === "ar" ? skill.displayNameAr : skill.displayNameEn })
                    : t("enable", { name: locale === "ar" ? skill.displayNameAr : skill.displayNameEn })
                  }
                >
                  <span className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${isEnabled ? "bg-brand-500" : "bg-slate-700"}`}>
                    <span className={`absolute start-1 inline-block h-4 w-4 rounded-full bg-white shadow transition-transform ${isEnabled ? (isArabic ? "-translate-x-6" : "translate-x-6") : "translate-x-0"}`} />
                  </span>
                </button>
              </div>

              {/* Domain keywords */}
              {skill.domainKeywords.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {skill.domainKeywords.slice(0, 5).map((keyword) => (
                    <span
                      key={keyword}
                      className="text-xs px-2 py-1 bg-white/5 text-slate-300 border border-white/10 rounded-full"
                    >
                      {keyword}
                    </span>
                  ))}
                </div>
              )}

              {/* Min company size notice */}
              {skill.minCompanySize && (
                <div className="mt-3 text-xs text-slate-500">
                  {t("recommended", { count: skill.minCompanySize })}
                </div>
              )}

              {/* Status indicator */}
              <div className="mt-4 pt-4 border-t border-white/10">
                <div className="flex items-center gap-2">
                  <div
                    className={`
                      h-2 w-2 rounded-full
                      ${isEnabled ? "bg-emerald-400" : "bg-slate-600"}
                    `}
                  />
                  <span className="text-sm text-slate-300">
                    {isLoading ? t("updating") : isEnabled ? t("enabled") : t("disabled")}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer info */}
      <div className="mt-8 p-4 glass border border-brand-500/20 rounded-xl">
        <p className="text-sm text-brand-100">
          <><strong>{t("note")}</strong> {t("disabledDescription")}</>
        </p>
      </div>
    </div>
  );
}
