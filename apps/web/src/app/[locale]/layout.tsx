import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { NextIntlClientProvider } from "next-intl";
import { getMessages, setRequestLocale } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { getSiteUrl } from "@/lib/site-url";
import { buildRootMetadata } from "@/lib/seo-metadata";
import ErrorBoundary from "@/components/ErrorBoundary";

export function generateStaticParams() {
  return routing.locales.map((locale) => ({ locale }));
}

// Locale resolved from route params — never getLocale()/getMessages()
// (request-scoped; awaiting them here pushes metadata into <body>).
// Deeper segments (guides) override title/description/canonical; the
// hreflang set below covers every page that does not set its own.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale: raw } = await params;
  return buildRootMetadata({
    locale: raw === "ar" ? "ar" : "en",
    siteUrl: getSiteUrl(),
  });
}

export default async function LocaleLayout({ children, params }: { children: React.ReactNode; params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  if (!routing.locales.includes(locale as "ar" | "en")) notFound();
  setRequestLocale(locale);
  const messages = await getMessages();
  return (
    <NextIntlClientProvider messages={messages}>
      <ErrorBoundary>
        {children}
      </ErrorBoundary>
    </NextIntlClientProvider>
  );
}
