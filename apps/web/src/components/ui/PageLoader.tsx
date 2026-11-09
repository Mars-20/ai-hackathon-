"use client";

// ─────────────────────────────────────────────────────────────────────────────
// PageLoader — accessible, bilingual full-page and section loading component.
//
// Design decisions:
// - Role="status" + aria-label for accessibility (screen readers announce status).
// - Bilingual default messages (Arabic/English) auto-detected from html dir/lang.
// - Seamless dark-theme styling consistent with AI-OS Validation Copilot tokens.
// ─────────────────────────────────────────────────────────────────────────────

import { useEffect, useState } from "react";
import { clsx } from "clsx";

export interface PageLoaderProps {
  /** Optional custom message shown beneath the spinner */
  message?: string;
  /** Arabic translation of the message if custom message provided */
  messageAr?: string;
  /** Whether to render as full viewport overlay or container relative */
  fullScreen?: boolean;
  /** Optional container className */
  className?: string;
}

const DEFAULT_MESSAGES = {
  en: "Analyzing and preparing validation workspace...",
  ar: "جاري التحليل وتجهيز مساحة التحقق...",
};

export function PageLoader({
  message,
  messageAr,
  fullScreen = false,
  className,
}: PageLoaderProps) {
  const [isRtl, setIsRtl] = useState(false);

  useEffect(() => {
    if (typeof document !== "undefined") {
      setIsRtl(document.documentElement.dir === "rtl" || document.documentElement.lang === "ar");
    }
  }, []);

  const displayMessage = isRtl
    ? (messageAr || message || DEFAULT_MESSAGES.ar)
    : (message || DEFAULT_MESSAGES.en);

  return (
    <div
      role="status"
      aria-label={displayMessage}
      dir={isRtl ? "rtl" : "ltr"}
      className={clsx(
        "flex flex-col items-center justify-center p-8 transition-opacity duration-300",
        fullScreen
          ? "fixed inset-0 z-50 bg-[#080b14]/90 backdrop-blur-md"
          : "w-full min-h-[280px]",
        className
      )}
    >
      <div className="relative flex items-center justify-center">
        {/* Ambient glow */}
        <div className="absolute h-16 w-16 rounded-full bg-[#5c7cfa]/20 blur-xl animate-pulse" />

        {/* Outer spinner ring */}
        <div className="h-12 w-12 rounded-full border-2 border-white/10 border-t-[#5c7cfa] animate-spin" />

        {/* Inner pulsing core */}
        <div className="absolute h-4 w-4 rounded-full bg-[#7950f2] animate-ping opacity-75" />
      </div>

      {displayMessage && (
        <p className="mt-5 text-sm font-medium text-slate-300 tracking-wide animate-pulse text-center max-w-sm">
          {displayMessage}
        </p>
      )}

      {/* Screen reader only live notification */}
      <span className="sr-only">{displayMessage}</span>
    </div>
  );
}

export default PageLoader;
