import { getLocale, getMessages } from "next-intl/server";
import { getSiteUrl } from "@/lib/site-url";
import { buildLandingJsonLd, type FaqItem } from "@/lib/seo-jsonld";
import type { AppLocale } from "@/lib/i18n-path";
import LandingClient from "./landing-client";

// Server wrapper: emits JSON-LD structured data at request time and keeps
// all interactivity isolated in LandingClient. The client tree still
// server-renders, so headings, copy, and FAQ stay in the initial HTML.
export default async function LandingPage() {
  const rawLocale = await getLocale();
  const locale: AppLocale = rawLocale === "ar" ? "ar" : "en";
  const messages = (await getMessages()) as unknown as {
    landing?: { faq?: { items?: FaqItem[] } };
  };
  const faqs = messages.landing?.faq?.items ?? [];
  const jsonLd = buildLandingJsonLd({ locale, siteUrl: getSiteUrl(), faqs });
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <LandingClient />
    </>
  );
}
