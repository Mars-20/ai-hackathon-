"use client";

import { useSyncExternalStore } from "react";

const SERVER_SNAPSHOT = "en|ltr";

function getDocumentLocaleSnapshot(): string {
  if (typeof document === "undefined") return SERVER_SNAPSHOT;
  const lang = document.documentElement.lang === "ar" ? "ar" : "en";
  const direction = document.documentElement.dir === "rtl" || lang === "ar" ? "rtl" : "ltr";
  return `${lang}|${direction}`;
}

function subscribeToDocumentLocale(onStoreChange: () => void): () => void {
  if (typeof document === "undefined") return () => {};

  const observer = new MutationObserver(onStoreChange);
  observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["dir", "lang"],
  });
  return () => observer.disconnect();
}

export function useDocumentLocale() {
  const snapshot = useSyncExternalStore(
    subscribeToDocumentLocale,
    getDocumentLocaleSnapshot,
    () => SERVER_SNAPSHOT,
  );
  const [lang, direction] = snapshot.split("|");

  return { lang: lang === "ar" ? "ar" : "en", isRtl: direction === "rtl" } as const;
}
