"use client";

import { useState } from "react";

export function TelegramLinkPanel({
  locale,
  linkedAt,
  username,
}: {
  locale: string;
  linkedAt: string | null;
  username: string | null;
}) {
  const isAr = locale === "ar";
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return (
    <section className="mt-8 rounded-xl border p-6">
      {linkedAt ? (
        <p className="mb-4">{isAr ? `الحساب مرتبط${username ? ` باسم @${username}` : ""}.` : `Connected${username ? ` as @${username}` : ""}.`}</p>
      ) : (
        <p className="mb-4">{isAr ? "لا يوجد حساب تيليجرام مرتبط." : "No Telegram account is connected."}</p>
      )}
      <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50" onClick={createLink} disabled={busy}>
        {busy ? (isAr ? "جارٍ الإنشاء…" : "Creating…") : (isAr ? "إنشاء رابط ربط آمن" : "Create secure connection link")}
      </button>
      {url && <a className="mt-4 block break-all underline" href={url} target="_blank" rel="noreferrer">{isAr ? "افتح تيليجرام لإكمال الربط (صالح 10 دقائق)" : "Open Telegram to finish linking (valid for 10 minutes)"}</a>}
      {error && <p role="alert" className="mt-3 text-sm text-red-600">{error}</p>}
      <p className="mt-4 text-sm text-muted-foreground">
        {isAr ? "يمكنك إنشاء رابط جديد لإعادة الربط. تأكد من فتحه في محادثة خاصة مع البوت." : "Create a fresh link to reconnect. Open it in a private chat with the bot."}
      </p>
    </section>
  );
}
