/** @type {import('next').NextConfig} */
// R8 (Task 3): next-intl plugin wires ./src/i18n/request.ts so that
// getLocale()/getMessages() resolve the [locale] param at runtime.
// Without this, /ar renders English/LTR.
const createNextIntlPlugin = require("next-intl/plugin");
const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");
const path = require("node:path");

// Allow the configured Supabase endpoint (including self-hosted and local
// development instances) without broadening connect-src to arbitrary hosts.
const supabaseConnectSources = (() => {
  try {
    const endpoint = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL);
    const sources = [endpoint.origin];
    if (endpoint.protocol === "https:") sources.push(`wss://${endpoint.host}`);
    if (endpoint.protocol === "http:") sources.push(`ws://${endpoint.host}`);
    return sources;
  } catch {
    return [];
  }
})();

// ── Security Headers ───────────────────────────────────────────────────────
// Applied to every response (pages + API routes + static assets).
// Tune CSP connect-src when adding new upstream API providers.
// NOTE: 'unsafe-inline' and 'unsafe-eval' in script-src are required by the
// Next.js App Router runtime (hydration scripts). Harden with nonce-based
// CSP in a future pass once Next.js adds native nonce support for the router.
const SECURITY_HEADERS = [
  {
    // Prevent MIME-type sniffing — always honor the declared Content-Type.
    key: "X-Content-Type-Options",
    value: "nosniff",
  },
  {
    // Block all iframe embedding — eliminates clickjacking surface.
    key: "X-Frame-Options",
    value: "DENY",
  },
  {
    // Send full URL only on same-origin requests; only origin on cross-origin.
    key: "Referrer-Policy",
    value: "strict-origin-when-cross-origin",
  },
  {
    // Disable dangerous browser features the app does not use.
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), interest-cohort=()",
  },
  {
    // Allow DNS prefetch for font/CDN performance.
    key: "X-DNS-Prefetch-Control",
    value: "on",
  },
  {
    // HSTS: enforce HTTPS for 2 years, include subdomains, preload-eligible.
    // Only meaningful in prod (Vercel terminates TLS; dev is HTTP).
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    // Content Security Policy.
    // connect-src: every external API domain the app talks to.
    // TODO: replace unsafe-inline/unsafe-eval with nonce-based CSP once
    // Next.js App Router supports server-side nonce injection for hydration.
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: https: blob:",
      [
        "connect-src 'self'",
        "https://*.supabase.co",
        "wss://*.supabase.co",
        ...supabaseConnectSources,
        "https://api.groq.com",
        "https://generativelanguage.googleapis.com",
        "https://api.apollo.io",
        "https://api.snov.io",
        "https://api.exa.ai",
        "https://*.upstash.io",
      ].join(" "),
      "frame-ancestors 'none'",
      "base-uri 'self'",
      "form-action 'self'",
    ].join("; "),
  },
];

const nextConfig = {
  // Keep the monorepo root available to Vercel's file tracer for runtime
  // Skill Pack reads while tracing only the explicit pack asset directory.
  outputFileTracingRoot: path.join(__dirname, "../../"),
  outputFileTracingIncludes: {
    "/api/*": ["../../packages/skill-packs/**/*"],
  },
  experimental: {
    serverActions: {
      // Enumerate every origin that may send Server Actions.
      // Filter out empty strings from missing NEXT_PUBLIC_SITE_URL in dev.
      allowedOrigins: [
        "localhost:3000",
        process.env.NEXT_PUBLIC_SITE_URL,
        "ai-hackathon-gray.vercel.app",
      ].filter(Boolean),
    },
  },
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
  typescript: {
    ignoreBuildErrors: false,
  },
  // Attach SECURITY_HEADERS to every route — pages, API, and static files.
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: SECURITY_HEADERS,
      },
      {
        source: "/api/:path*",
        headers: [
          { key: "Cache-Control", value: "private, no-store, max-age=0, must-revalidate" },
          { key: "Pragma", value: "no-cache" },
        ],
      },
    ];
  },
};

module.exports = withNextIntl(nextConfig);
