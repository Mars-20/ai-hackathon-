export type AppLocale = "ar" | "en";
export function stripLocale(pathname: string): { locale: AppLocale | null; rest: string } {
  const m = pathname.match(/^\/(ar|en)(?=\/|$)/);
  if (!m) return { locale: null, rest: pathname };
  return { locale: m[1] as AppLocale, rest: pathname.slice(3) || "/" };
}
export function withLocale(path: string, locale: AppLocale): string {
  const clean = path.startsWith("/") ? path : `/${path}`;
  return `/${locale}${clean === "/" ? "" : clean}`;
}
// Functional routes that must never get a locale prefix (OAuth callback,
// auth handlers, ...). Locale-redirecting them 404s since no /ar|/en
// variants exist — the OAuth code would never be exchanged.
// Crawler files (robots.txt, sitemap.xml, llms.txt, web manifest) are
// served from the domain root: a locale-prefix redirect would 404 them
// and hide the site's crawl rules from search engines.
const LOCALE_EXEMPT_FILES = new Set([
  "/robots.txt",
  "/sitemap.xml",
  "/llms.txt",
  "/manifest.webmanifest",
  // Next.js generated metadata files: locale-redirecting them 404s the
  // favicon and social cards.
  "/icon",
  "/opengraph-image",
]);
export function isLocaleExemptPath(pathname: string): boolean {
  if (LOCALE_EXEMPT_FILES.has(pathname)) return true;
  return pathname === "/auth" || pathname.startsWith("/auth/");
}
