import type { Metadata } from "next";
import Link from "next/link";
import { getLocale, getMessages } from "next-intl/server";
import { getSiteUrl } from "@/lib/site-url";
import { GUIDES, type Guide } from "@/lib/guides";
import type { AppLocale } from "@/lib/i18n-path";

interface GuidesCopy {
  indexTitle?: string;
  indexDescription?: string;
}

async function getCopy(): Promise<{ locale: AppLocale; copy: GuidesCopy }> {
  const messages = (await getMessages()) as unknown as { guides?: GuidesCopy };
  // getMessages/getLocale resolve through the middleware-propagated locale
  // header, so copy always matches the URL locale (see Task 5b ruling).
  const locale: AppLocale = ((await getLocale()) === "ar" ? "ar" : "en");
  return { locale, copy: messages.guides ?? {} };
}

// Guides index: server-rendered link hub so crawlers discover every
// article without executing JavaScript. Copy comes from messages/*
// (no hardcoded literals); article titles come from the guides table.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const origin = getSiteUrl().trim().replace(/\/+$/, "");
  const { copy } = await getCopy();
  return {
    title: copy.indexTitle ?? "Guides",
    description: copy.indexDescription ?? "",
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
  const { copy } = await getCopy();
  return (
    <main>
      <h1>{copy.indexTitle ?? "Guides"}</h1>
      {copy.indexDescription ? <p>{copy.indexDescription}</p> : null}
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
