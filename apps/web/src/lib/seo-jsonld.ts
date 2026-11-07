import type { AppLocale } from "@/lib/i18n-path";

export interface FaqItem {
  q: string;
  a: string;
}

// JSON-LD blocks for the landing page, per locale. Pure so it stays
// unit-tested; the [locale] layout serializes the result into a
// <script type="application/ld+json"> tag. Descriptions mirror the root
// metadata copy so head tags and structured data never disagree.
const DESCRIPTION: Record<AppLocale, string> = {
  en: "Stop building the wrong thing. Validate your startup idea with AI-powered evidence.",
  ar: "تحقق من فكرة مشروعك بأدلة حقيقية قبل ما تصرف وقت وفلوس.",
};

const NAME: Record<AppLocale, string> = {
  en: "Validation Copilot — AI-Powered Startup Validation",
  ar: "مساعد التحقق — تحقق من فكرتك قبل ما تبني",
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildLandingJsonLd({ locale, siteUrl, faqs }: { locale: AppLocale; siteUrl: string; faqs: FaqItem[] }): Record<string, any>[] {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  const canonical = `${origin}/${locale}`;
  return [
    {
      "@context": "https://schema.org",
      "@type": "SoftwareApplication",
      name: NAME[locale],
      description: DESCRIPTION[locale],
      url: canonical,
      applicationCategory: "BusinessApplication",
      operatingSystem: "Web",
      inLanguage: ["en", "ar"],
      offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    },
    {
      "@context": "https://schema.org",
      "@type": "Organization",
      name: NAME[locale],
      url: origin,
    },
    {
      "@context": "https://schema.org",
      "@type": "WebSite",
      name: NAME[locale],
      url: origin,
      inLanguage: ["en", "ar"],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      mainEntity: faqs.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
}

// Article block for guide pages. Author is the publisher Organization;
// datePublished comes from the guide content table so structured data
// and visible bylines always agree.
export interface ArticleInput {
  locale: AppLocale;
  siteUrl: string;
  slug: string;
  headline: string;
  description: string;
  datePublished: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildArticleJsonLd({ locale, siteUrl, slug, headline, description, datePublished }: ArticleInput): Record<string, any> {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline,
    description,
    url: `${origin}/${locale}/guides/${slug}`,
    inLanguage: locale,
    datePublished,
    author: { "@type": "Organization", name: NAME[locale], url: origin },
  };
}
