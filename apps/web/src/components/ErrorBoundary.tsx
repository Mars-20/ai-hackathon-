"use client";

// ─────────────────────────────────────────────────────────────────────────────
// ErrorBoundary — production-grade React error boundary with bilingual (AR/EN)
// support and branded error UI. Wraps subtrees to catch render-time JS errors
// before they propagate to Next.js global-error.tsx.
//
// Design decisions:
// - Class component: required by React — only class components can implement
//   componentDidCatch / getDerivedStateFromError lifecycle methods.
// - RTL detection: reads document.documentElement.dir at error-time so it works
//   even when rendered outside the Next.js [locale] route segment.
// - Dev vs Prod: stack trace visible only in development to avoid leaking
//   internals in production builds.
// - Fallback prop: callers may supply a custom ReactNode to override the
//   default branded error UI entirely.
// ─────────────────────────────────────────────────────────────────────────────

import React, { Component, ErrorInfo, ReactNode } from "react";
import { clsx } from "clsx";

// ── Types ────────────────────────────────────────────────────────────────────

interface ErrorBoundaryProps {
  /** The subtree to protect. */
  children: ReactNode;
  /**
   * Optional custom fallback UI. When provided it completely replaces the
   * default branded error screen. Receives the caught error for custom display.
   */
  fallback?: (error: Error, reset: () => void) => ReactNode;
  /**
   * Optional callback invoked after every caught error.
   * Useful for forwarding to Sentry / analytics.
   */
  onError?: (error: Error, errorInfo: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  isRtl: boolean;
}

// ── Bilingual copy ────────────────────────────────────────────────────────────

const COPY = {
  en: {
    heading: "Something went wrong",
    body: "An unexpected error occurred. Our team has been notified.",
    tryAgain: "Try again",
    report: "Report issue",
    devLabel: "Developer details",
  },
  ar: {
    heading: "حدث خطأ ما",
    body: "حدث خطأ غير متوقع. تم إخطار فريقنا.",
    tryAgain: "حاول مجدداً",
    report: "الإبلاغ عن المشكلة",
    devLabel: "تفاصيل المطوّر",
  },
} as const;

// ── SVG icon ─────────────────────────────────────────────────────────────────

function ErrorIcon({ className }: { className?: string }) {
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
      <path d="M12 9v4m0 4h.01" />
      <path d="M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
    </svg>
  );
}

// ── Default fallback UI ───────────────────────────────────────────────────────

interface DefaultFallbackProps {
  error: Error;
  isRtl: boolean;
  onReset: () => void;
}

function DefaultFallback({ error, isRtl, onReset }: DefaultFallbackProps) {
  const lang = isRtl ? "ar" : "en";
  const t = COPY[lang];
  const isDev = process.env.NODE_ENV === "development";

  return (
    <div
      dir={isRtl ? "rtl" : "ltr"}
      className={clsx(
        "flex min-h-[320px] w-full flex-col items-center justify-center gap-6",
        "rounded-2xl border border-white/5 bg-[#111827] p-8 text-center",
      )}
      role="alert"
      aria-live="assertive"
    >
      {/* Icon */}
      <div className="flex h-16 w-16 items-center justify-center rounded-full bg-red-500/10 ring-1 ring-red-500/30">
        <ErrorIcon className="h-8 w-8 text-red-400" />
      </div>

      {/* Copy */}
      <div className="flex flex-col gap-2">
        <h2 className="text-lg font-bold text-slate-100">{t.heading}</h2>
        <p className="max-w-sm text-sm text-slate-400">{t.body}</p>
      </div>

      {/* Dev stack */}
      {isDev && (
        <details className="w-full max-w-lg text-left">
          <summary className="cursor-pointer text-xs font-medium text-slate-500 hover:text-slate-300">
            {t.devLabel}
          </summary>
          <pre className="mt-2 max-h-48 overflow-auto rounded-lg border border-white/5 bg-black/40 p-3 text-left text-xs text-red-300">
            {error.stack ?? error.message}
          </pre>
        </details>
      )}

      {/* Actions */}
      <div className="flex flex-wrap items-center justify-center gap-3">
        <button
          onClick={onReset}
          className={clsx(
            "btn-glow inline-flex items-center gap-2 rounded-xl px-5 py-2.5",
            "text-sm font-semibold text-white transition-all",
          )}
        >
          {t.tryAgain}
        </button>
        <button
          onClick={() => {
            /* Placeholder: open support modal or mailto */
          }}
          className={clsx(
            "inline-flex items-center gap-2 rounded-xl border border-white/10",
            "bg-white/5 px-5 py-2.5 text-sm font-semibold text-slate-300",
            "transition-all hover:border-white/20 hover:bg-white/10",
          )}
        >
          {t.report}
        </button>
      </div>
    </div>
  );
}

// ── ErrorBoundary class ───────────────────────────────────────────────────────

/**
 * ErrorBoundary wraps a React subtree and catches render-time errors before
 * they crash the entire page. Renders a branded, bilingual (AR/EN) fallback UI
 * and exposes reset functionality so the user can recover without a full reload.
 *
 * @example
 * <ErrorBoundary onError={(err) => Sentry.captureException(err)}>
 *   <MyFeaturePanel />
 * </ErrorBoundary>
 */
export default class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null, isRtl: false };
    this.handleReset = this.handleReset.bind(this);
  }

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    // Detect RTL at error-time so the UI matches the current locale even when
    // rendered outside the [locale] segment (e.g., in RootLayout).
    const isRtl =
      typeof document !== "undefined"
        ? document.documentElement.dir === "rtl"
        : false;
    return { hasError: true, error, isRtl };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    // Forward to caller-supplied handler (e.g., Sentry, analytics).
    this.props.onError?.(error, errorInfo);

    // Surface in dev console for quick debugging.
    if (process.env.NODE_ENV === "development") {
      console.error("[ErrorBoundary] Caught error:", error, errorInfo);
    }
  }

  handleReset() {
    this.setState({ hasError: false, error: null });
  }

  render() {
    const { hasError, error, isRtl } = this.state;
    const { children, fallback } = this.props;

    if (!hasError || !error) return children;

    // Caller-supplied fallback takes full control.
    if (fallback) return fallback(error, this.handleReset);

    return (
      <DefaultFallback error={error} isRtl={isRtl} onReset={this.handleReset} />
    );
  }
}
