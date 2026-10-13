/** @type {import('next').NextConfig} */
// R8 (Task 3): next-intl plugin wires ./src/i18n/request.ts so that
// getLocale()/getMessages() resolve the [locale] param at runtime.
// Without this, /ar renders English/LTR.
const createNextIntlPlugin = require("next-intl/plugin");
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
// Next.js streams metadata into <body> for user agents outside its
// built-in bot list — and that list misses plain Googlebot plus every AI
// answer-engine crawler. Crawlers ignore body-placed meta tags, so extend
// (never replace) the default via htmlLimitedBots to force blocking,
// head-placed metadata renders for them. Pinned by
// src/lib/__tests__/html-limited-bots.test.ts.
const { HTML_LIMITED_BOT_UA_RE_STRING } = require("next/dist/shared/lib/router/utils/is-bot");
const SEO_BOT_ADDITIONS = [
  "Googlebot", // plain Googlebot has no hyphen; the default only matches *-Google / Google-*
  "GPTBot",
  "ClaudeBot",
  "PerplexityBot",
  "CCBot",
  "Google-Extended",
].join("|");
const nextConfig = {
  // Top-level (not experimental): replaces the default list, hence the
  // default source is interpolated above rather than dropped.
  htmlLimitedBots: new RegExp(`${HTML_LIMITED_BOT_UA_RE_STRING}|${SEO_BOT_ADDITIONS}`, "i"),
  experimental: {
    serverActions: {
      allowedOrigins: ["localhost:3000"],
    },
  },
  typescript: {
    ignoreBuildErrors: false,
  },
  eslint: {
    ignoreDuringBuilds: false,
  },
};

module.exports = withNextIntl(nextConfig);
