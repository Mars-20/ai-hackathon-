// ─────────────────────────────────────────────────────────────────────────────
// Proxy — Auth Session Refresh + Route Protection + Locale Routing
// Runs on every request to keep Supabase session cookies fresh
// Protected routes: /validate, /dashboard, /history, /assistant, /workspace/*, /admin/*
// Locale routing: every page path carries an /ar|/en prefix (detect + redirect)
// ─────────────────────────────────────────────────────────────────────────────

import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isAssistantOpen } from "@/lib/assistant/gate";
import { stripLocale, isLocaleExemptPath } from "@/lib/i18n-path";

// Routes that require authentication (matched against the locale-stripped path)
const PROTECTED_ROUTES = ["/validate", "/dashboard", "/history", "/assistant", "/workspace", "/admin", "/invite"];
// Routes only for unauthenticated users (redirect logged-in users away)
const AUTH_ROUTES = ["/login", "/signup"];

// Strict CSP (F-03): nonce + strict-dynamic, applied ONLY to dynamic
// (force-dynamic / auth-gated) routes. Static pages (landing) keep the
// next.config.js CSP fallback: a build-time-cached HTML page cannot carry a
// per-response nonce, so nonce-CSP there would block its own hydration
// scripts. Removing 'unsafe-inline' from static pages requires making them
// dynamic (documented Next.js perf/edge-cache tradeoff) — tracked as
// residual risk, not done blindly.
const NONCE_CSP_PREFIXES = ["/validate", "/dashboard", "/login", "/signup", "/history", "/assistant", "/workspace", "/admin", "/settings", "/invite", "/companion", "/memories", "/reports", "/surveys", "/files"];
function buildNonceCsp(nonce: string): string {
  const isDev = process.env.NODE_ENV !== "production";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic' https://apis.google.com${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: https: blob:",
    "connect-src 'self' https://*.supabase.co wss://*.supabase.co https://api.groq.com https://generativelanguage.googleapis.com https://api.apollo.io https://api.snov.io https://api.exa.ai https://*.upstash.io",
    "object-src 'none'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "form-action 'self'",
  ].join("; ");
}
function randomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return btoa(String.fromCharCode(...bytes));
}

type Locale = "ar" | "en";
function detectLocale(req: NextRequest): Locale {
  const cookie = req.cookies.get("NEXT_LOCALE")?.value;
  if (cookie === "ar" || cookie === "en") return cookie;
  const al = req.headers.get("accept-language") ?? "";
  return /^ar\b/i.test(al.split(",")[0]?.trim() ?? "") ? "ar" : "en";
}

export async function proxy(request: NextRequest) {
  // Mirror next-intl's own middleware: expose the path locale to Server
  // Components via header. The root layout resolves getLocale() before
  // [locale]/layout calls setRequestLocale — without this header the
  // early resolution React-caches 'en' for the whole request and /ar
  // renders English (wrong-language content, canonical, and hreflang).
  const { locale: pathLocale, rest: strippedRest } = stripLocale(request.nextUrl.pathname);
  const requestHeaders = new Headers(request.headers);
  if (pathLocale) requestHeaders.set("x-next-intl-locale", pathLocale);
  const needsNonce = NONCE_CSP_PREFIXES.some((p) => strippedRest.startsWith(p));
  const nonce = needsNonce ? randomNonce() : null;
  const nonceCsp = nonce ? buildNonceCsp(nonce) : null;
  if (nonce) requestHeaders.set("x-nonce", nonce);
  // Next extracts the nonce from the CSP on the incoming request while it
  // renders framework scripts. Sending only x-nonce leaves those scripts
  // without a nonce, so the response policy below would block hydration.
  if (nonceCsp) requestHeaders.set("Content-Security-Policy", nonceCsp);
  const applyCsp = (res: NextResponse) => {
    if (nonceCsp) res.headers.set("Content-Security-Policy", nonceCsp);
    return res;
  };
  const forwardRequest = { headers: requestHeaders };

  let supabaseResponse = NextResponse.next({ request: forwardRequest });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet: { name: string; value: string; options: CookieOptions }[]) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value)
          );
          supabaseResponse = NextResponse.next({ request: forwardRequest });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options)
          );
        },
      },
    }
  );

  // Refresh session — IMPORTANT: do not add any logic between createServerClient
  // and supabase.auth.getUser() as it can cause session issues
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const { pathname } = request.nextUrl;

  // Functional auth routes (OAuth callback, ...) are not localizable pages.
  // Serve them as-is: locale-prefix redirecting would 404 (/en/auth/callback
  // does not exist) and the OAuth code would never be exchanged. Session
  // refresh above still applies.
  if (isLocaleExemptPath(pathname)) {
    return applyCsp(supabaseResponse);
  }

  // Redirects start cookie-free, so re-apply the refreshed Supabase session
  // cookies onto every redirect — otherwise each redirect drops the refresh.
  const redirectWithSession = (url: URL) => {
    const res = NextResponse.redirect(url);
    for (const cookie of supabaseResponse.cookies.getAll()) {
      res.cookies.set(cookie);
    }
    return applyCsp(res);
  };

  // 1) Locale-prefix redirect: paths without /ar|/en get one — cookie
  // (NEXT_LOCALE literal; routing.localeCookie is an object under
  // next-intl 4.14.9, never a plain string) wins, then Accept-Language.
  const { locale, rest } = stripLocale(pathname);
  if (!locale) {
    const target = detectLocale(request);
    const url = request.nextUrl.clone();
    url.pathname = `/${target}${pathname === "/" ? "" : pathname}`;
    const res = redirectWithSession(url);
    res.cookies.set("NEXT_LOCALE", target, {
      path: "/",
      maxAge: 31536000,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
    });
    return res;
  }

  // 2) Auth guards match the stripped `rest` path — including the /assistant
  // rollout gate (matching `pathname` would silently disable it under /ar|/en).
  // Redirect targets keep the locale prefix to avoid a second redirect hop.
  if (!isAssistantOpen() && rest.startsWith("/assistant") && user) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = `/${locale}/dashboard`;
    dashboardUrl.search = "";
    return redirectWithSession(dashboardUrl);
  }

  // Redirect unauthenticated users away from protected routes
  const isProtected = PROTECTED_ROUTES.some((r) => rest.startsWith(r));
  if (isProtected && !user) {
    const loginUrl = request.nextUrl.clone();
    loginUrl.pathname = `/${locale}/login`;
    loginUrl.searchParams.set("next", pathname); // preserve intended destination (with locale)
    return redirectWithSession(loginUrl);
  }

  // Redirect authenticated users away from auth routes
  const isAuthRoute = AUTH_ROUTES.some((r) => rest.startsWith(r));
  if (isAuthRoute && user) {
    const dashboardUrl = request.nextUrl.clone();
    dashboardUrl.pathname = `/${locale}/dashboard`;
    return redirectWithSession(dashboardUrl);
  }

  return applyCsp(supabaseResponse);
}

export const config = {
  matcher: [
    /*
     * Match all request paths except:
     * - _next/static (static files)
     * - _next/image (image optimization)
     * - favicon.ico, sitemap.xml, robots.txt
     * - api routes (handled separately)
     */
    "/((?!_next/static|_next/image|favicon.ico|api/).*)",
  ],
};
