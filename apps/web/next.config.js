/** @type {import('next').NextConfig} */
// R8 (Task 3): next-intl plugin wires ./src/i18n/request.ts so that
// getLocale()/getMessages() resolve the [locale] param at runtime.
// Without this, /ar renders English/LTR.
// eslint-disable-next-line @typescript-eslint/no-require-imports -- Next config is CommonJS.
const createNextIntlPlugin = require("next-intl/plugin");
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const nextConfig = {
  // Top-level (not experimental). Streaming metadata is disabled ENTIRELY:
  // Next.js streams <title>/<meta> tags into <body> for any user agent
  // outside its built-in bot list — a list that misses plain Googlebot and
  // every AI answer-engine crawler, and can never cover future bots or
  // JS-executing crawlers using browser UAs. Match-all forces blocking,
  // head-placed metadata for every request. Safe: every metadata resolver
  // in the tree is synchronous or params-only (pinned by
  // metadata-placement.test.ts), so first-byte is not gated on fetching.
  // Pinned by src/lib/__tests__/html-limited-bots.test.ts.
  htmlLimitedBots: /.*/i,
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
