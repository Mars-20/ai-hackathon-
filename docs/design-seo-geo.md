# SEO + GEO Enhancement — Decision Spec

Date: 2026-10-13. Scope: full slice (C), phased. Brainstormed with user; approved to spec+plan.

## 1. Understanding

- **Goal**: best-practice SEO (Google) + GEO (generative-engine visibility + MENA/regional presence), `en` + `ar`.
- **Platform reality**: Next.js 15, `next-intl` `localePrefix: "always"` (`/en`, `/ar`, default `en`); landing is a 384-line client component with no per-page metadata; `public/` holds only `robots.txt`; no sitemap/manifest/icons/structured data; app routes (`/validate`, `/dashboard`, `/admin`) are auth-gated and already `Disallow`ed.
- **Live bug**: middleware locale-redirects every non-prefixed path except `/auth/*`, so `/robots.txt` 307s to `/en/robots.txt` → 404. Crawlers cannot read crawl rules. Fixing this anchors the work.
- **Placeholder rot**: `robots.txt` sitemap points at `https://your-domain.com/sitemap.xml`.

## 2. Assumptions / constraints

- Canonical domain derives from `NEXT_PUBLIC_SITE_URL` with Vercel-URL fallback; never hardcoded.
- New visible strings go through `messages/en.json` + `messages/ar.json` with latin-digits parity (existing `i18n-keys.test.ts` convention).
- No changes to auth, RLS, or the agent/lead-finder loop. No new env vars besides reusing the site-URL one.
- PowerShell 5.1: `& "C:\Program Files\nodejs\npm.cmd" run ...` in `apps/web`; verify with `run test:ci` only.

## 3. Decision

Implement in two phases. Phase 1 (foundations + AI visibility) ships as one pass because GEO rides the same metadata/content pipes. Phase 2 adds citation-earning content.

### Phase 1 — Crawlability + metadata + AI visibility

1. `isLocaleExemptPath`: exempt `/robots.txt`, `/sitemap.xml`, `/llms.txt`, `/manifest.webmanifest` (+ keep `/auth/*`).
2. Root layout: `metadataBase` from env, absolute canonical + `alternates.languages` (`en`, `ar`, `x-default`), full `openGraph` + `twitter` cards, OG image (`/opengraph-image` route or static asset per locale).
3. Dynamic `sitemap.ts` (locale-prefixed public URLs only) + dynamic `robots.ts` (real sitemap URL, `Disallow` app/API routes, explicit AI-crawler allows: GPTBot, Claude-Bot/ClaudeBot, PerplexityBot, Google-Extended, CCBot); delete static placeholder `robots.txt`.
4. JSON-LD in server components: `SoftwareApplication` + `Organization` on landing, `FAQPage` on landing FAQ, `WebSite` with `inLanguage`.
5. Server wrapper for the landing: move copy/headings into server-rendered JSX (client component keeps interactivity), proper h1–h3 hierarchy, quotable fact blocks, per-locale `title`/`description` with regional keywords.
6. `llms.txt` (static, bilingual summary + key links) served locale-exempt.
7. `noindex` metadata on all private/app routes (belt and suspenders with robots `Disallow`).
8. Favicon + `manifest.ts` (per-locale name) + theme-color.
9. Vitest pins: middleware exemptions, absolute hreflang/canonical per locale, sitemap/robots content, `noindex` on private routes, JSON-LD validity.

### Phase 2 — Guides section

- `/[locale]/guides` index + `/[locale]/guides/[slug]` static pages, 2 seed bilingual evergreen guides (startup-validation topics), `Article` schema, sitemap entries, internal links from landing.
- Editorial note: content rots without ownership; seeds establish the pattern, user owns the calendar.

## 4. Success criteria

- `/robots.txt`, `/sitemap.xml`, `/llms.txt` return 200 with the real domain (no redirects).
- Rich-results validator clean (SoftwareApplication/Organization/FAQPage/Article); Lighthouse SEO 100; both locales byte-checked for parity; `tsc` clean, `test:ci` green.
