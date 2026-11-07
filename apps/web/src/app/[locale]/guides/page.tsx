import type { Metadata } from "next";
import Link from "next/link";
import { getSiteUrl } from "@/lib/site-url";
import { GUIDES, type Guide } from "@/lib/guides";
import type { AppLocale } from "@/lib/i18n-path";
import enMessages from "../../../../messages/en.json";
import arMessages from "../../../../messages/ar.json";

interface GuidesCopy {
  indexTitle: string;
  indexDescription: string;
}

const COPY: Record<AppLocale, GuidesCopy> = {
  en: (enMessages as { guides: GuidesCopy }).guides,
  ar: (arMessages as { guides: GuidesCopy }).guides,
};

// Guides index: server-rendered link hub so crawlers discover every
// article without executing JavaScript. Copy comes from static message
// imports keyed by URL locale — never getMessages()/getLocale(), which
// are request-scoped and would push this metadata into <body>.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  const locale: AppLocale = raw === "ar" ? "ar" : "en";
  const origin = getSiteUrl().trim().replace(/\/+$/, "");
  const copy = COPY[locale];
  return {
    title: copy.indexTitle,
    description: copy.indexDescription,
    alternates: {
      canonical: `${origin}/${locale}/guides`,
      languages: { en: `${origin}/en/guides`, ar: `${origin}/ar/guides` },
    },
  };
}

export default async function GuidesIndexPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale: raw } = await params;
  const locale: AppLocale = raw === "ar" ? "ar" : "en";
  const copy = COPY[locale];
  return (
    <main>
      <h1>{copy.indexTitle}</h1>
      <p>{copy.indexDescription}</p>
      <ul>
        {GUIDES.map((guide: Guide) => (
          <li key={guide.slug}>
            <Link href={`/${locale}/guides/${guide.slug}`}>
              {guide[locale].title}
            </Link>
            <p>{guide[locale].description}</p>
          </li>
        ))}
      </ul>
    </main>
  );
}
