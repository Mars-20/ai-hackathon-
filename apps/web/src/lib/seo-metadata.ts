import type { Metadata } from "next";
import type { AppLocale } from "@/lib/i18n-path";

const COPY: Record<AppLocale, { title: string; description: string; ogLocale: string }> = {
  en: {
    title: "Validation Copilot — AI-Powered Startup Validation",
    description: "Stop building the wrong thing. Validate your startup idea with AI-powered evidence.",
    ogLocale: "en_US",
  },
  ar: {
    title: "مساعد التحقق — تحقق من فكرتك قبل ما تبني",
    description: "تحقق من فكرة مشروعك بأدلة حقيقية قبل ما تصرف وقت وفلوس.",
    ogLocale: "ar_EG",
  },
};

// Shared by every private app segment layout: authenticated pages must
// never be indexed, backing the robots.txt Disallow with a meta tag.
export const noindexMetadata: Metadata = {
  robots: { index: false, follow: false },
};

// Root metadata shared by every page: absolute canonical + hreflang
// alternates (en/ar/x-default), Open Graph and Twitter cards. Pure so it
// is unit-testable; the root layout delegates to it.
export function buildRootMetadata({ locale, siteUrl }: { locale: AppLocale; siteUrl: string }): Metadata {
  const origin = siteUrl.trim().replace(/\/+$/, "");
  const copy = COPY[locale];
  const canonical = `${origin}/${locale}`;
  return {
    metadataBase: new URL(origin),
    title: copy.title,
    description: copy.description,
    alternates: {
      canonical,
      languages: {
        en: `${origin}/en`,
        ar: `${origin}/ar`,
        "x-default": `${origin}/en`,
      },
    },
    openGraph: {
      type: "website",
      siteName: copy.title,
      title: copy.title,
      description: copy.description,
      url: canonical,
      locale: copy.ogLocale,
    },
    twitter: {
      card: "summary_large_image",
      title: copy.title,
      description: copy.description,
    },
    robots: { index: true, follow: true },
  };
}
