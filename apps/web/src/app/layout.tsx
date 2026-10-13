import type { Metadata } from "next";
import { Suspense } from "react";
import "./globals.css";
import { getLocale } from "next-intl/server";
import { Inter, Cairo } from "next/font/google";
import { getSiteUrl } from "@/lib/site-url";
import { buildRootMetadata } from "@/lib/seo-metadata";
import type { AppLocale } from "@/lib/i18n-path";
import AssistantFloatProvider from "@/components/AssistantFloatProvider";
import HtmlLocaleSync from "@/components/HtmlLocaleSync";

const inter = Inter({ subsets: ["latin"], variable: "--font-en" });
const cairo = Cairo({ subsets: ["arabic", "latin"], variable: "--font-ar" });

export async function generateMetadata(): Promise<Metadata> {
  const locale = (await getLocale()) as AppLocale;
  return buildRootMetadata({ locale: locale === "ar" ? "ar" : "en", siteUrl: getSiteUrl() });
}

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const locale = await getLocale();
  const isAr = locale === "ar";
  return (
    <html lang={locale} dir={isAr ? "rtl" : "ltr"} className={isAr ? cairo.variable : inter.variable} suppressHydrationWarning>
      <body className="min-h-dvh relative z-10">
        <Suspense fallback={null}>
          <HtmlLocaleSync />
        </Suspense>
        {children}
        <AssistantFloatProvider />
      </body>
    </html>
  );
}
