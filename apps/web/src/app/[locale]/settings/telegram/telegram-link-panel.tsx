"use client";

import { useState } from "react";

export function TelegramLinkPanel({
  locale,
  linkedAt,
  username,
  botLinkToken,
}: {
  locale: string;
  linkedAt: string | null;
  username: string | null;
  botLinkToken: string | null;
}) {
  const isAr = locale === "ar";
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [botLinked, setBotLinked] = useState(false);

  async function createLink() {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/telegram/link-token", { method: "POST" });
      const body = await response.json();
      if (!response.ok || typeof body.url !== "string") throw new Error(body.error || "Could not create link");
      setUrl(body.url);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not create link");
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
      if (!response.ok) throw new Error(body.error || "Could not link Telegram.");
      setBotLinked(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not link Telegram.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-8 rounded-xl border p-6">
      {botLinkToken ? (
        <p className="mb-4">{isAr ? "هذا الرابط صادر من محادثة تيليجرام. أكّد الربط لحساب AI-OS الحالي." : "This link came from Telegram. Confirm linking it to your current AI-OS account."}</p>
      ) : linkedAt ? (
        <p className="mb-4">{isAr ? `الحساب مرتبط${username ? ` باسم @${username}` : ""}.` : `Connected${username ? ` as @${username}` : ""}.`}</p>
      ) : (
        <p className="mb-4">{isAr ? "لا يوجد حساب تيليجرام مرتبط." : "No Telegram account is connected."}</p>
      )}
      {botLinkToken ? (
        botLinked ? (
          <p role="status" className="font-medium text-green-700">{isAr ? "تم ربط حساب تيليجرام بنجاح. يمكنك العودة إلى البوت." : "Telegram connected successfully. You can return to the bot."}</p>
        ) : (
          <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" onClick={confirmBotLink} disabled={busy}>
            {busy ? (isAr ? "جارٍ الربط…" : "Connecting…") : (isAr ? "تأكيد ربط حساب تيليجرام" : "Confirm Telegram account")}
          </button>
        )
      ) : (
        <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" onClick={createLink} disabled={busy}>
          {busy ? (isAr ? "جارٍ الإنشاء…" : "Creating…") : (isAr ? "إنشاء رابط ربط آمن" : "Create secure connection link")}
        </button>
      )}
      {!botLinkToken && url && <a className="mt-4 block break-all underline" href={url} target="_blank" rel="noreferrer">{isAr ? "افتح تيليجرام لإكمال الربط (صالح 10 دقائق)" : "Open Telegram to finish linking (valid for 10 minutes)"}</a>}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      {!botLinkToken && <p className="mt-4 text-sm text-muted-foreground">
        {isAr ? "يمكنك إنشاء رابط جديد لإعادة الربط. تأكد من فتحه في محادثة خاصة مع البوت." : "Create a fresh link to reconnect. Open it in a private chat with the bot."}
      </p>}
    </section>
  );
}
