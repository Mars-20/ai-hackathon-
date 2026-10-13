import { getLocale, getMessages } from "next-intl/server";
import Link from "next/link";
import { getSiteUrl } from "@/lib/site-url";
import { GUIDES } from "@/lib/guides";
import { buildLandingJsonLd, type FaqItem } from "@/lib/seo-jsonld";
import type { AppLocale } from "@/lib/i18n-path";
import LandingClient from "./landing-client";

// Server wrapper: emits JSON-LD structured data at request time and keeps
// all interactivity isolated in LandingClient. The client tree still
// server-renders, so headings, copy, and FAQ stay in the initial HTML.
// The guides nav below is server-rendered so the article internal-link
// graph is present even before hydration.
export default async function LandingPage() {
  const rawLocale = await getLocale();
  const locale: AppLocale = rawLocale === "ar" ? "ar" : "en";
  const messages = (await getMessages()) as unknown as {
    landing?: { faq?: { items?: FaqItem[] }; guides?: { title?: string; blurb?: string } };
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
      <nav aria-label={messages.landing?.guides?.title ?? "Guides"}>
        <p>{messages.landing?.guides?.blurb ?? ""}</p>
        <ul>
          {GUIDES.map((guide) => (
            <li key={guide.slug}>
              <Link href={`/${locale}/guides/${guide.slug}`}>
                {guide[locale].title}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
    </>
  );
}
