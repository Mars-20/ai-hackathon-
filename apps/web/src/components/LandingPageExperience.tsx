"use client";

import type { LandingPageSection } from "../../../../packages/tools/landing-page";
import type { CSSProperties } from "react";
import { useState } from "react";
import { useTranslations } from "next-intl";

type LandingPageExperienceProps = {
  sections: LandingPageSection[];
  direction: "ltr" | "rtl";
  language?: "arabic" | "english" | "bilingual";
  ctaGoal?: "email_capture" | "waitlist_signup" | "demo_booking" | "presale";
  published?: boolean;
  pageId?: string;
  bilingualConsentText?: string;
};

const sectionLabelKeys: Record<LandingPageSection["sectionType"], string> = {
  hero: "hero", problem: "problem", solution: "solution", social_proof: "socialProof", cta: "cta", faq: "faq",
};

export function LandingPageExperience({
  sections,
  direction,
  language = "english",
  ctaGoal = "waitlist_signup",
  published = false,
  pageId,
  bilingualConsentText,
}: LandingPageExperienceProps) {
  const t = useTranslations("landingExperience");
  const [leadState, setLeadState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const isArabic = language === "arabic" || (language === "bilingual" && direction === "rtl");
  const consentKey = ctaGoal === "demo_booking" ? "demoBooking" : ctaGoal === "presale" ? "presale" : "productUpdates";
  const visibleConsentText = language === "bilingual" && bilingualConsentText
    ? bilingualConsentText
    : t(`consent.${consentKey}`);
  const hero = sections.find((section) => section.sectionType === "hero");
  const contentSections = sections.filter((section) => section.sectionType !== "hero");
  const cta = sections.find((section) => section.sectionType === "cta");
  const accent = "#c76a3d";

  if (!hero) return null;

  return (
    <div
      dir={direction}
      lang={isArabic ? "ar" : "en"}
      className="landing-experience min-h-dvh overflow-hidden bg-[#f3f0e8] text-[#202521]"
      style={{ "--landing-accent": accent } as CSSProperties}
    >
      <header className="relative z-10 mx-auto flex max-w-7xl items-center justify-between px-6 py-6 md:px-12">
        <a href="#top" className="flex items-center gap-3 font-semibold tracking-tight" aria-label={t("backToTop")}>
          <span aria-hidden="true" className="grid size-9 place-items-center rounded-full bg-[#202521]">
            <span className="size-2.5 rounded-full bg-[#d99874]" />
          </span>
        </a>
        <a href="#signup" className="rounded-full border border-[#202521]/20 px-4 py-2 text-sm font-semibold transition hover:border-[#202521]">
          {hero.ctaLabel ?? t("getStarted")}
        </a>
      </header>

      <section id="top" className="relative mx-auto grid min-h-[76dvh] max-w-7xl items-center gap-12 px-6 pb-20 pt-10 md:grid-cols-[1.15fr_.85fr] md:px-12 md:pb-28">
        <div className="relative z-10 max-w-3xl">
          <p className="mb-7 flex items-center gap-3 text-xs font-semibold uppercase tracking-[.22em] text-[#5c6259]">
            <span className="h-px w-10 bg-[var(--landing-accent)]" />
            {t("builtAroundNeed")}
          </p>
          <h1 className="max-w-3xl text-5xl font-semibold leading-[1.05] tracking-[-.055em] md:text-7xl">{hero.headline}</h1>
          <p className="mt-7 max-w-xl text-lg leading-8 text-[#555c53] md:text-xl">{hero.bodyText}</p>
          <a href="#signup" className="mt-9 inline-flex items-center gap-4 rounded-full bg-[#202521] px-6 py-4 text-sm font-semibold text-white transition hover:-translate-y-0.5 hover:bg-[#39433b] focus:outline-none focus:ring-2 focus:ring-[var(--landing-accent)] focus:ring-offset-2">
            {hero.ctaLabel ?? t("getStarted")}
            <span aria-hidden="true">{direction === "rtl" ? "←" : "→"}</span>
          </a>
          <p className="mt-5 text-xs text-[#6d736a]">{t("promise")}</p>
        </div>
        <div className="relative mx-auto aspect-[.88] w-full max-w-[430px]">
          <div className="absolute inset-5 rotate-[-7deg] rounded-[48%_48%_12%_12%] bg-[#d9dfd2]" />
          <div className="absolute inset-0 overflow-hidden rounded-[48%_48%_12%_12%] border border-[#202521]/10 bg-[#dfe5d9] shadow-[0_28px_70px_rgba(32,37,33,.12)]">
            <div className="absolute inset-0 opacity-45" style={{ backgroundImage: "linear-gradient(135deg, transparent 45%, rgba(255,255,255,.75) 45.2%, transparent 45.6%), radial-gradient(circle at 70% 30%, #fff 0 1px, transparent 2px)", backgroundSize: "100% 100%, 24px 24px" }} />
            <div className="absolute -right-4 top-16 size-44 rounded-full border border-[#7c907f]/40" />
            <div className="absolute -right-12 top-28 size-64 rounded-full border border-[#7c907f]/30" />
            <div className="absolute bottom-[18%] left-[14%] h-[42%] w-[63%] rounded-t-[48%] bg-[#879a88]" />
            <div className="absolute bottom-[18%] left-[14%] h-[24%] w-[63%] bg-[#b8c2ae]" />
            <div className="absolute bottom-[18%] left-[14%] h-px w-[63%] bg-[#596d5d]" />
            <div className="absolute bottom-[13%] left-1/2 -translate-x-1/2 text-[10px] font-semibold uppercase tracking-[.24em] text-[#596d5d]">{t("values")}</div>
            <span className="absolute left-[18%] top-[23%] size-3 rounded-full bg-[var(--landing-accent)]" />
            <span className="absolute right-[21%] top-[46%] size-2 rounded-full bg-[#f3f0e8]" />
          </div>
          <div className="absolute -bottom-2 -left-2 max-w-48 rounded-2xl border border-[#202521]/10 bg-[#faf9f5] p-4 shadow-xl md:-left-8">
            <p className="text-[10px] font-semibold uppercase tracking-[.18em] text-[#71776e]">{t("questionTested")}</p>
            <p className="mt-2 line-clamp-3 text-sm font-medium leading-5">{hero.bodyText}</p>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-7xl px-6 md:px-12">
        {contentSections.map((section, index) => {
          const isFaq = section.sectionType === "faq";
          const isCta = section.sectionType === "cta";
          const label = t(`sections.${sectionLabelKeys[section.sectionType]}`);
          if (isCta) {
            return (
              <section key={`${section.sectionType}-${index}`} id="signup" className="my-12 grid gap-8 rounded-[2rem] bg-[#202521] px-7 py-10 text-[#f3f0e8] md:my-20 md:grid-cols-[1fr_auto] md:items-end md:px-12 md:py-14">
                <div className="max-w-2xl">
                  <p className="mb-4 text-xs font-semibold uppercase tracking-[.2em] text-[#d99874]">{label}</p>
                  <h2 className="text-3xl font-semibold tracking-tight md:text-5xl">{section.headline}</h2>
                  <p className="mt-4 max-w-xl leading-7 text-white/70">{section.bodyText}</p>
                </div>
                {published && pageId ? (
                  <form
                    className="grid w-full max-w-md gap-3"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (leadState === "sending") return;
                      setLeadState("sending");
                      const form = event.currentTarget;
                      const formData = new FormData(form);
                      try {
                        const response = await fetch(`/api/landing-pages/${pageId}/leads`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          body: JSON.stringify({ email: formData.get("email"), consent: formData.get("consent") === "on" }),
                        });
                        if (!response.ok) throw new Error("lead capture failed");
                        setLeadState("sent");
                        form.reset();
                      } catch {
                        setLeadState("error");
                      }
                    }}
                  >
                    <label className="sr-only" htmlFor={`email-${pageId}`}>{t("emailAddress")}</label>
                    <input id={`email-${pageId}`} name="email" type="email" autoComplete="email" required placeholder={t("emailAddress")} className="min-h-14 rounded-xl border border-white/20 bg-white/10 px-4 text-sm text-white placeholder:text-white/50 focus:outline-none focus:ring-2 focus:ring-[#d99874]" />
                    <label className="flex items-start gap-3 text-xs leading-5 text-white/70">
                      <input name="consent" type="checkbox" required className="mt-1 size-4 accent-[#d99874]" />
                      <span>{visibleConsentText}</span>
                    </label>
                    <button type="submit" disabled={leadState === "sending"} className="inline-flex min-h-14 items-center justify-center gap-4 rounded-full bg-[#d99874] px-6 font-semibold text-[#202521] transition hover:bg-[#e6ad8b] focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-[#202521] disabled:opacity-60">
                      {leadState === "sending" ? t("sending") : section.ctaLabel ?? cta?.ctaLabel ?? t("getStarted")}
                      <span aria-hidden="true">{direction === "rtl" ? "←" : "→"}</span>
                    </button>
                    <p aria-live="polite" className="min-h-5 text-xs text-white/70">
                      {leadState === "sent" ? t("submitted") : leadState === "error" ? t("submitFailed") : ""}
                    </p>
                  </form>
                ) : (
                  <a href="#top" className="inline-flex min-h-14 items-center justify-center gap-4 rounded-full bg-[#d99874] px-6 font-semibold text-[#202521] transition hover:bg-[#e6ad8b] focus:outline-none focus:ring-2 focus:ring-white focus:ring-offset-2 focus:ring-offset-[#202521]">
                    {section.ctaLabel ?? cta?.ctaLabel ?? t("getStarted")}
                    <span aria-hidden="true">{direction === "rtl" ? "←" : "→"}</span>
                  </a>
                )}
              </section>
            );
          }
          return (
            <section key={`${section.sectionType}-${index}`} className={`grid gap-8 border-t border-[#202521]/15 py-12 md:grid-cols-[.7fr_1.3fr] md:py-16 ${section.sectionType === "solution" ? "md:ps-16" : ""}`}>
              <div>
                <p className="text-xs font-semibold uppercase tracking-[.2em] text-[#71776e]">{String(index + 1).padStart(2, "0")} / {label}</p>
                <h2 className="mt-4 max-w-sm text-2xl font-semibold leading-tight tracking-tight md:text-3xl">{section.headline}</h2>
              </div>
              <div className="max-w-2xl">
                <p className="text-lg leading-8 text-[#555c53]">{section.bodyText}</p>
                {isFaq && <details className="mt-7 border-t border-[#202521]/15 pt-5"><summary className="cursor-pointer text-sm font-semibold">{t("faqQuestion")}</summary><p className="mt-3 max-w-xl text-sm leading-6 text-[#555c53]">{section.bodyText}</p></details>}
                {section.sectionType === "social_proof" && <p className="mt-7 inline-flex items-center gap-2 text-xs font-semibold uppercase tracking-[.12em] text-[#68766a]"><span className="size-2 rounded-full bg-[var(--landing-accent)]" />{t("evidenceCopy")}</p>}
              </div>
            </section>
          );
        })}
      </div>

      <footer className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 border-t border-[#202521]/15 px-6 py-8 text-xs text-[#6d736a] md:px-12">
        <span>{t("validationPage")}</span>
        <span>{published ? t("availableNow") : t("preview")}</span>
      </footer>
    </div>
  );
}
