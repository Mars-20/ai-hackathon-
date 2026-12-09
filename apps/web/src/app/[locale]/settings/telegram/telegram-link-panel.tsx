"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";

export function TelegramLinkPanel({
  linkedAt,
  username,
  botLinkToken,
}: {
  linkedAt: string | null;
  username: string | null;
  botLinkToken: string | null;
}) {
  const t = useTranslations("telegramSettings");
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [botLinked, setBotLinked] = useState(false);
  const [connection, setConnection] = useState({ linkedAt, username });
  const refreshing = useRef(false);

  const refreshConnection = useCallback(async (signal?: AbortSignal) => {
    if (refreshing.current) return;
    refreshing.current = true;
    try {
      const response = await fetch("/api/telegram/status", {
        cache: "no-store",
        signal,
      });
      if (!response.ok) return;
      const body: unknown = await response.json();
      if (typeof body !== "object" || body === null) return;
      const status = body as { linked?: unknown; username?: unknown; linkedAt?: unknown };
      if (typeof status.linked !== "boolean") return;
      setConnection({
        linkedAt:
          status.linked && typeof status.linkedAt === "string"
            ? status.linkedAt
            : null,
        username:
          status.linked && typeof status.username === "string"
            ? status.username
            : null,
      });
    } catch {
      // Keep the last confirmed state during temporary network or session errors.
    } finally {
      refreshing.current = false;
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") {
        void refreshConnection(controller.signal);
      }
    };
    const initialRefresh = window.setTimeout(refreshWhenVisible, 0);
    const poll = window.setInterval(refreshWhenVisible, 5000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      controller.abort();
      window.clearTimeout(initialRefresh);
      window.clearInterval(poll);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, [refreshConnection]);

  async function createLink() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/telegram/link-token", { method: "POST" });
      const body = await response.json();
      if (!response.ok || typeof body.url !== "string") throw new Error(body.error || t("createFailed"));
      setUrl(body.url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("createFailed"));
    } finally {
      setBusy(false);
    }
  }

  async function confirmBotLink() {
    if (!botLinkToken) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/telegram/link-from-bot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token: botLinkToken }),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || t("linkFailed"));
      setBotLinked(true);
      void refreshConnection();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("linkFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 rounded-xl border p-6">
      {botLinkToken ? (
        <p className="mb-4">{t("telegramOriginNotice")}</p>
      ) : connection.linkedAt ? (
        <p className="mb-4">{connection.username ? t("connectedAs", { username: connection.username }) : t("connected")}</p>
      ) : (
        <p className="mb-4">{t("notConnected")}</p>
      )}
      {botLinkToken ? (
        botLinked ? (
          <p role="status" className="font-medium text-green-700">{t("linkedSuccessfully")}</p>
        ) : (
          <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" onClick={confirmBotLink} disabled={busy}>
            {busy ? t("connecting") : t("confirmLink")}
          </button>
        )
      ) : (
        <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" onClick={createLink} disabled={busy}>
          {busy ? t("creating") : t("createLink")}
        </button>
      )}
      {!botLinkToken && url && <a className="mt-4 block break-all underline" href={url} target="_blank" rel="noreferrer">{t("openTelegram")}</a>}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {!botLinkToken && <p className="mt-4 text-sm text-muted-foreground">
        {t("hint")}
      </p>}
    </section>
  );
}
