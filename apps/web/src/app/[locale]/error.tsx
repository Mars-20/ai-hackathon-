"use client";

// ─────────────────────────────────────────────────────────────────────────────
// [locale]/error.tsx — Next.js 15 segment-level error boundary.
// Catches unhandled errors within the localized route segment.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import Link from "next/link";

interface LocaleErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

const COPY = {
  en: {
    heading: "Page encounter an error",
    body: "We were unable to render this section. You can try refreshing it.",
    tryAgain: "Try again",
    goHome: "Back to Dashboard",
  },
  ar: {
    heading: "واجهت الصفحة خطأ",
    body: "تعذر عرض هذا القسم. يمكنك محاولة إعادة المحاولة.",
    tryAgain: "حاول مجدداً",
    goHome: "العودة إلى لوحة التحكم",
  },
} as const;

export default function LocaleError({ error, reset }: LocaleErrorProps) {
  const [isRtl, setIsRtl] = useState(false);

  useEffect(() => {
    if (typeof document !== "undefined") {
      setIsRtl(document.documentElement.dir === "rtl" || document.documentElement.lang === "ar");
    }
  }, []);

  const t = isRtl ? COPY.ar : COPY.en;

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center"
    >
      <div className="rounded-2xl border border-white/10 bg-[#111827] p-8 max-w-md w-full shadow-2xl flex flex-col items-center">
        <div className="h-12 w-12 rounded-full bg-rose-500/10 border border-rose-500/20 flex items-center justify-center text-rose-400 mb-4">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            className="h-6 w-6"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="10" />
            <line x1="12" y1="8" x2="12" y2="12" />
            <line x1="12" y1="16" x2="12.01" y2="16" />
          </svg>
        </div>

        <h2 className="text-xl font-bold text-white mb-2">{t.heading}</h2>
        <p className="text-sm text-slate-400 mb-6 leading-relaxed">{t.body}</p>

        {process.env.NODE_ENV === "development" && error?.message && (
          <div className="w-full text-left p-3 mb-6 rounded-lg bg-black/40 border border-white/5 text-xs text-rose-300 font-mono overflow-auto max-h-32">
            {error.message}
          </div>
        )}

        <div className="flex gap-3 w-full">
          <button
            onClick={() => reset()}
            className="flex-1 py-2.5 px-4 rounded-xl bg-[#5c7cfa] hover:bg-[#4c6ef5] text-white text-sm font-semibold transition-colors duration-150 shadow-md"
          >
            {t.tryAgain}
          </button>
          <Link
            href="/"
            className="flex-1 py-2.5 px-4 rounded-xl bg-white/5 hover:bg-white/10 text-slate-300 hover:text-white text-sm font-medium transition-colors duration-150 border border-white/10 flex items-center justify-center"
          >
            {t.goHome}
          </Link>
        </div>
      </div>
    </div>
  );
}
