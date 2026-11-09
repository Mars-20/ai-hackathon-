"use client";

// ─────────────────────────────────────────────────────────────────────────────
// global-error.tsx — Next.js 15 root error boundary (app directory).
//
// This file is the last-resort error handler: it catches errors that escape
// every nested error.tsx boundary, including errors inside RootLayout itself.
// Because it replaces the entire document, it must render <html> and <body>.
//
// Design decisions:
// - Reads `lang` from the <html> element at runtime to infer locale/direction.
//   We cannot use next-intl here because the locale segment may have failed.
// - Minimal dependencies: no imports from internal helpers that might throw.
// - Tailwind CSS only; custom CSS vars defined in globals.css are available
//   because Next.js injects them even when this page is active.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { clsx } from "clsx";

// ── Types ────────────────────────────────────────────────────────────────────

interface GlobalErrorProps {
  /** The error caught by Next.js at the root boundary level. */
  error: Error & { digest?: string };
  /** Call this to remount the root segment and attempt recovery. */
  reset: () => void;
}

// ── Bilingual copy ────────────────────────────────────────────────────────────

const COPY = {
  en: {
    heading: "Something went wrong",
    body: "A critical error occurred. Please try again or refresh the page.",
    tryAgain: "Try again",
    refresh: "Refresh page",
  },
  ar: {
    heading: "حدث خطأ فادح",
    body: "حدث خطأ جسيم. يُرجى المحاولة مجدداً أو تحديث الصفحة.",
    tryAgain: "حاول مجدداً",
    refresh: "تحديث الصفحة",
  },
} as const;

// ── SVG icon (inline — no external deps safe here) ───────────────────────────

function CriticalIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

// ── Component ─────────────────────────────────────────────────────────────────

/**
 * GlobalError is Next.js 15's root-level error boundary page.
 * It must render its own `<html>` and `<body>` tags because it replaces
 * the entire document tree when activated.
 *
 * RTL / locale is detected from the `lang` attribute set on <html> by
 * RootLayout — it persists in the DOM even when this error page activates.
 */
export default function GlobalError({ error, reset }: GlobalErrorProps) {
  const [isRtl, setIsRtl] = useState(false);
  const [lang, setLang] = useState<"en" | "ar">("en");
  const isDev = process.env.NODE_ENV === "development";

  // Detect locale/direction from the existing <html> element (set by RootLayout).
  useEffect(() => {
    const htmlEl = document.documentElement;
    const detectedLang = htmlEl.lang === "ar" ? "ar" : "en";
    setLang(detectedLang);
    setIsRtl(htmlEl.dir === "rtl" || detectedLang === "ar");
  }, []);

  const t = COPY[lang];

  return (
    <html lang={lang} dir={isRtl ? "rtl" : "ltr"}>
      <body
        className={clsx(
          "min-h-dvh bg-[#080b14] text-slate-100",
          "font-sans antialiased",
        )}
        style={{
          fontFamily: "'Inter', system-ui, sans-serif",
        }}
      >
        {/* Subtle radial gradient background — mirrors globals.css body::before */}
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-0"
          style={{
            background:
              "radial-gradient(ellipse 80% 50% at 50% -20%, rgba(92,124,250,0.12) 0%, transparent 60%)," +
              "radial-gradient(ellipse 60% 40% at 80% 80%, rgba(121,80,242,0.07) 0%, transparent 50%)",
          }}
        />

        {/* Centered error panel */}
        <main
          className="relative z-10 flex min-h-dvh flex-col items-center justify-center gap-8 px-4 py-16 text-center"
          role="main"
        >
          {/* Brand wordmark */}
          <span
            className={clsx(
              "bg-gradient-to-r from-[#5c7cfa] to-[#9775fa]",
              "bg-clip-text text-transparent",
              "text-xl font-black tracking-tight",
            )}
          >
            AI-OS
          </span>

          {/* Icon */}
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-red-500/10 ring-1 ring-red-500/25 ring-offset-2 ring-offset-transparent">
            <CriticalIcon className="h-10 w-10 text-red-400" />
          </div>

          {/* Copy */}
          <div className="flex flex-col gap-3">
            <h1 className="text-2xl font-bold text-slate-50 sm:text-3xl">
              {t.heading}
            </h1>
            <p className="max-w-md text-sm leading-relaxed text-slate-400 sm:text-base">
              {t.body}
            </p>
            {/* Error digest (non-sensitive identifier Next.js surfaces) */}
            {error.digest && (
              <p className="text-xs text-slate-600">
                Error ID: {error.digest}
              </p>
            )}
          </div>

          {/* Dev stack */}
          {isDev && (
            <details className="w-full max-w-lg text-left">
              <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-300">
                Developer details
              </summary>
              <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-white/5 bg-black/50 p-3 text-xs text-red-300">
                {error.stack ?? error.message}
              </pre>
            </details>
          )}

          {/* CTA buttons */}
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              onClick={reset}
              className={clsx(
                "inline-flex items-center gap-2 rounded-xl px-6 py-3",
                "bg-gradient-to-r from-[#5c7cfa] to-[#7950f2]",
                "text-sm font-semibold text-white shadow-lg",
                "transition-all hover:opacity-90 hover:-translate-y-0.5",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#5c7cfa]",
              )}
            >
              {t.tryAgain}
            </button>
            <button
              onClick={() => window.location.reload()}
              className={clsx(
                "inline-flex items-center gap-2 rounded-xl border border-white/10",
                "bg-white/5 px-6 py-3 text-sm font-semibold text-slate-300",
                "transition-all hover:border-white/20 hover:bg-white/10 hover:-translate-y-0.5",
                "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/30",
              )}
            >
              {t.refresh}
            </button>
          </div>
        </main>
      </body>
    </html>
  );
}
