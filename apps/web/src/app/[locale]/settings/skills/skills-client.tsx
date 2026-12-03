"use client";

/**
 * Skills Management Client Component
 * 
 * Interactive UI for enabling/disabling skill packs with optimistic updates.
 */

import { useState } from "react";
import { SKILL_PACKS } from "../../../../../../../../packages/tools/src/skill-activation";
import type { SkillMetadata } from "../../../../../../../../packages/tools/src/skill-activation";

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
  const [enabledSkills, setEnabledSkills] = useState<Set<string>>(
    new Set(initialEnabledSkills)
  );
  const [loading, setLoading] = useState<Set<string>>(new Set());
  const [error, setError] = useState<string | null>(null);

  const isArabic = locale === "ar";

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
        setError(data.error || "Failed to update skill");
      }
    } catch (err) {
      // Revert on exception
      setEnabledSkills(new Set(initialEnabledSkills));
      setError("Network error — please try again");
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
          {isArabic ? "إدارة المهارات" : "Skills Management"}
        </h1>
        <p className="text-gray-600">
          {isArabic
            ? "فعّل أو عطّل حزم المهارات لمساحة العمل الخاصة بك"
            : "Enable or disable skill packs for your workspace"}
        </p>
      </div>

      {error && (
        <div className="mb-4 p-4 bg-red-50 border border-red-200 rounded-lg text-red-800">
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
                p-6 border-2 rounded-lg transition-all
                ${isEnabled ? "border-blue-500 bg-blue-50" : "border-gray-200 bg-white"}
                ${isLoading ? "opacity-50" : ""}
              `}
            >
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <h3 className="text-xl font-semibold mb-1">
                    {isArabic ? skill.displayNameAr : skill.displayNameEn}
                  </h3>
                  <p className="text-sm text-gray-600">
                    {isArabic ? skill.descriptionAr : skill.descriptionEn}
                  </p>
                </div>
                <button
                  onClick={() => handleToggle(skill.skillName, isEnabled)}
                  disabled={isLoading}
                  className={`
                    relative inline-flex h-6 w-11 items-center rounded-full
                    transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2
                    ${isEnabled ? "bg-blue-600" : "bg-gray-200"}
                    ${isLoading ? "cursor-not-allowed" : "cursor-pointer"}
                  `}
                  aria-label={
                    isEnabled
                      ? isArabic
                        ? `تعطيل ${skill.displayNameAr}`
                        : `Disable ${skill.displayNameEn}`
                      : isArabic
                      ? `تفعيل ${skill.displayNameAr}`
                      : `Enable ${skill.displayNameEn}`
                  }
                >
                  <span
                    className={`
                      inline-block h-4 w-4 transform rounded-full bg-white transition-transform
                      ${isEnabled ? "translate-x-6" : "translate-x-1"}
                    `}
                  />
                </button>
              </div>

              {/* Domain keywords */}
              {skill.domainKeywords.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-3">
                  {skill.domainKeywords.slice(0, 5).map((keyword) => (
                    <span
                      key={keyword}
                      className="text-xs px-2 py-1 bg-gray-100 text-gray-700 rounded"
                    >
                      {keyword}
                    </span>
                  ))}
                </div>
              )}

              {/* Min company size notice */}
              {skill.minCompanySize && (
                <div className="mt-3 text-xs text-gray-500">
                  {isArabic
                    ? `مُوصى به للشركات من ${skill.minCompanySize}+ موظف`
                    : `Recommended for companies with ${skill.minCompanySize}+ employees`}
                </div>
              )}

              {/* Status indicator */}
              <div className="mt-4 pt-4 border-t border-gray-200">
                <div className="flex items-center gap-2">
                  <div
                    className={`
                      h-2 w-2 rounded-full
                      ${isEnabled ? "bg-green-500" : "bg-gray-400"}
                    `}
                  />
                  <span className="text-sm text-gray-600">
                    {isLoading
                      ? isArabic
                        ? "جاري التحديث..."
                        : "Updating..."
                      : isEnabled
                      ? isArabic
                        ? "مُفعّل"
                        : "Enabled"
                      : isArabic
                      ? "معطّل"
                      : "Disabled"}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Footer info */}
      <div className="mt-8 p-4 bg-blue-50 border border-blue-200 rounded-lg">
        <p className="text-sm text-blue-900">
          {isArabic ? (
            <>
              <strong>ملاحظة:</strong> المهارات المُعطّلة لن تظهر في روتر الـ Agent ولن تكون
              متاحة عبر الـ API. يمكنك تفعيلها في أي وقت.
            </>
          ) : (
            <>
              <strong>Note:</strong> Disabled skills will not appear in the Agent router and
              won't be accessible via API. You can enable them anytime.
            </>
          )}
        </p>
      </div>
    </div>
  );
}
