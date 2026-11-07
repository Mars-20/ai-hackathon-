import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getSiteUrl } from "@/lib/site-url";
import { GUIDES, getGuide } from "@/lib/guides";
import { buildArticleJsonLd } from "@/lib/seo-jsonld";
import type { AppLocale } from "@/lib/i18n-path";

export function generateStaticParams() {
  return GUIDES.map((guide) => ({ slug: guide.slug }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}): Promise<Metadata> {
  const { locale: raw, slug } = await params;
  const locale: AppLocale = raw === "ar" ? "ar" : "en";
  const content = getGuide(slug, locale);
  if (!content) return {};
  const origin = getSiteUrl().trim().replace(/\/+$/, "");
  return {
    title: content.title,
    description: content.description,
    alternates: {
      canonical: `${origin}/${locale}/guides/${slug}`,
      languages: {
        en: `${origin}/en/guides/${slug}`,
        ar: `${origin}/ar/guides/${slug}`,
      },
    },
    openGraph: {
      title: content.title,
      description: content.description,
      url: `${origin}/${locale}/guides/${slug}`,
      type: "article",
    },
  };
}

// Guide article: fully server-rendered (h1 + h2 sections) with an Article
// JSON-LD block. Content comes from params, not next-intl resolution, so
// the page cannot regress into the wrong-language React-cache trap.
export default async function GuideArticlePage({
  params,
}: {
  params: Promise<{ locale: string; slug: string }>;
}) {
  const { locale: raw, slug } = await params;
  const locale: AppLocale = raw === "ar" ? "ar" : "en";
  const guide = GUIDES.find((g) => g.slug === slug);
  const content = getGuide(slug, locale);
  if (!guide || !content) notFound();
  const siteUrl = getSiteUrl();
  const article = buildArticleJsonLd({
    locale,
    siteUrl,
    slug,
    headline: content.title,
    description: content.description,
    datePublished: guide.datePublished,
  });
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(article) }}
      />
      <main>
        <h1>{content.title}</h1>
        <p>
          <time dateTime={guide.datePublished}>{guide.datePublished}</time>
        </p>
        {content.sections.map((section) => (
          <section key={section.heading}>
            <h2>{section.heading}</h2>
            {section.body.map((para, i) => (
              <p key={i}>{para}</p>
            ))}
          </section>
        ))}
      </main>
    </>
  );
}
