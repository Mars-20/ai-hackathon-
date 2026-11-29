// ─────────────────────────────────────────────────────────────────────────────
// AnalyticsAutoRefresh — client island for the analytics page: re-runs the
// server-rendered graphs every 60s via router.refresh() (so charts stay
// server-computed; no client data fetching, no secrets). Refresh pauses
// while the tab is hidden (document.hidden / visibilitychange) and resumes
// on return. Countdown + last-updated label included.
// ─────────────────────────────────────────────────────────────────────────────
"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import type { AppLocale } from "@/lib/i18n-path";

const REFRESH_SECONDS = 60;

let lastUpdatedAt: number | null = null;
const lastUpdatedListeners = new Set<() => void>();

function subscribeToLastUpdated(onStoreChange: () => void) {
  lastUpdatedListeners.add(onStoreChange);
  return () => lastUpdatedListeners.delete(onStoreChange);
}

function getLastUpdatedSnapshot() {
  return lastUpdatedAt;
}

function updateLastUpdated(timestamp: number) {
  lastUpdatedAt = timestamp;
  lastUpdatedListeners.forEach((listener) => listener());
}

function subscribeToVisibility(onStoreChange: () => void) {
  if (typeof document === "undefined") return () => {};
  document.addEventListener("visibilitychange", onStoreChange);
  return () => document.removeEventListener("visibilitychange", onStoreChange);
}

function getVisibilitySnapshot() {
  return typeof document !== "undefined" && document.hidden;
}

function formatTime(date: Date, locale: AppLocale): string {
  return date.toLocaleTimeString(locale === "ar" ? "ar-EG-u-nu-latn" : "en-US", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export default function AnalyticsAutoRefresh() {
  const router = useRouter();
  const locale = useLocale() as AppLocale;
  const t = useTranslations("admin.autoRefresh");
  // Mount-guarded clock: rendering `new Date()` (or `document.hidden`)
  // during SSR/hydration emits server-clock HTML that the client almost
  // always mismatches (React #418 hydration error on every load). Render a
  // deterministic placeholder until mounted, then start the real clock.
  const lastUpdatedAt = useSyncExternalStore(
    subscribeToLastUpdated,
    getLastUpdatedSnapshot,
    () => null,
  );
  const paused = useSyncExternalStore(subscribeToVisibility, getVisibilitySnapshot, () => false);

  useEffect(() => {
    updateLastUpdated(Date.now());
  }, []);

  useEffect(() => {
    if (paused) return;
    const id = window.setTimeout(() => {
      router.refresh();
      updateLastUpdated(Date.now());
    }, REFRESH_SECONDS * 1000);
    return () => window.clearTimeout(id);
  }, [lastUpdatedAt, paused, router]);

  return (
    <p className="text-xs text-slate-500" aria-live="polite">
      {t("prefix")} {paused ? t("pausedNote") : t("intervalNote")} ·{" "}
      {t("updatedNote")} {lastUpdatedAt === null ? "—" : formatTime(new Date(lastUpdatedAt), locale)}
    </p>
  );
}
