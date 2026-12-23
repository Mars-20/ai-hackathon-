import { notFound } from "next/navigation";
import type { LandingPageSection } from "../../../../../../../packages/tools/landing-page";
import { LandingPageExperience } from "@/components/LandingPageExperience";
import { createServiceRoleClient } from "@/lib/supabase/server";
import arMessages from "../../../../../messages/ar.json";
import enMessages from "../../../../../messages/en.json";

export const dynamic = "force-dynamic";

export default async function PublishedLandingPage({
  params,
}: {
  params: Promise<{ locale: string; pageId: string }>;
}) {
  const { pageId } = await params;
  const supabase = createServiceRoleClient();
  const { data: page, error } = await supabase
    .from("landing_pages")
    .select("id, hero_headline, sections_json, published_at, language, layout_direction, cta_goal")
    .eq("id", pageId)
    .not("published_at", "is", null)
    .maybeSingle();

  if (error || !page) notFound();

  const sections = Array.isArray(page.sections_json)
    ? page.sections_json as unknown as LandingPageSection[]
    : [];
  const hero = sections.find((section) => section.sectionType === "hero");
  if (!hero) notFound();

  const direction = page.layout_direction === "rtl" ? "rtl" : "ltr";
  const language = page.language === "arabic" || page.language === "bilingual" ? page.language : "english";
  const consentKey = page.cta_goal === "demo_booking" ? "demoBooking" : page.cta_goal === "presale" ? "presale" : "productUpdates";
  const bilingualConsentText = language === "bilingual"
    ? `${enMessages.landingExperience.consent[consentKey]} / ${arMessages.landingExperience.consent[consentKey]}`
    : undefined;

  return (
    <main>
      <LandingPageExperience sections={sections} direction={direction} language={language} ctaGoal={page.cta_goal} published pageId={page.id} bilingualConsentText={bilingualConsentText} />
    </main>
  );
}
