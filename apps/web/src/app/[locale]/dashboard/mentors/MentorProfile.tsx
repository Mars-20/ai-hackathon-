"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { ArrowLeft, CalendarDays, Clock3, Globe2 } from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import MentorPhoto from "./MentorPhoto";
import { formatMinorCurrency } from "@/lib/mentors/money";

type Offer = { id: string; title_en: string; title_ar: string; description_en: string | null; description_ar: string | null; duration_minutes: number; price_minor: number; currency: string; modality: "platform_coordinated" | "mentor_external"; revision: number; category?: { name_en: string; name_ar: string } | null; specialty?: { name_en: string; name_ar: string } | null };
type Mentor = { id: string; display_name: string; bio: string | null; timezone: string; photo_url: string; offerings: Offer[] };
type Slot = { id: string; offering_id: string; start_at: string; end_at: string; timezone: string; revision: number };
const formatDate = (value: string, locale: string, timezone?: string) => new Intl.DateTimeFormat(locale, { dateStyle: "full", timeStyle: "short", ...(timezone ? { timeZone: timezone } : {}) }).format(new Date(value));

export default function MentorProfile({ mentorId }: { mentorId: string }) {
  const locale = useLocale() as AppLocale; const t = useTranslations("mentors");
  const [mentor, setMentor] = useState<Mentor | null>(null); const [offerId, setOfferId] = useState(""); const [slots, setSlots] = useState<Slot[]>([]); const [slotId, setSlotId] = useState("");
  const [loading, setLoading] = useState(true); const [saving, setSaving] = useState(false); const [message, setMessage] = useState(""); const [error, setError] = useState("");
  const [requestId, setRequestId] = useState("");
  const offer = useMemo(() => mentor?.offerings.find((item) => item.id === offerId) ?? null, [mentor, offerId]);
  const label = (en: string, ar: string) => locale === "ar" ? ar : en;
  useEffect(() => { let active = true; void fetch(`/api/mentors/${encodeURIComponent(mentorId)}`).then(async (response) => { if (!response.ok) throw new Error(); return response.json(); }).then((body) => { if (active) { setMentor(body.mentor); setOfferId(body.mentor.offerings[0]?.id ?? ""); } }).catch(() => { if (active) setError(t("profileError")); }).finally(() => { if (active) setLoading(false); }); return () => { active = false; }; }, [mentorId, t]);
  useEffect(() => { if (!offerId) return; let active = true; void fetch(`/api/mentors/${encodeURIComponent(mentorId)}/slots?offering_id=${encodeURIComponent(offerId)}`).then(async (response) => { if (!response.ok) throw new Error(); return response.json(); }).then((body) => { if (active) setSlots(body.slots ?? []); }).catch(() => { if (active) setError(t("availabilityError")); }); return () => { active = false; }; }, [mentorId, offerId, t]);
  async function book() {
    if (!offer || !slotId) return; const selected = slots.find((item) => item.id === slotId); if (!selected) return;
    setSaving(true); setError(""); setMessage(""); const intentId = requestId || crypto.randomUUID(); setRequestId(intentId);
    try { const response = await fetch("/api/mentors/bookings", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ slot_id: selected.id, expected_slot_revision: selected.revision, expected_offer_revision: offer.revision, expected_price_minor: offer.price_minor, request_id: intentId }) }); const body = await response.json(); if (!response.ok) { if (response.status === 409) throw new Error(t("slotChanged")); throw new Error(body.error || t("bookingError")); } setMessage(t("bookingSuccess")); }
    catch (caught) { setError(caught instanceof Error ? caught.message : t("bookingError")); }
    finally { setSaving(false); }
  }
  if (loading) return <main className="container-app pt-24 text-slate-400">{t("loading")}</main>;
  if (!mentor) return <main className="container-app pt-24"><div className="glass rounded-2xl p-8 text-rose-300">{error || t("mentorMissing")}</div></main>;
  return <main className="container-app min-h-dvh pt-24 pb-16" dir={locale === "ar" ? "rtl" : "ltr"}>
    <Link href={withLocale("/dashboard/mentors", locale)} className="inline-flex items-center gap-2 text-sm text-slate-400 hover:text-white mb-6"><ArrowLeft className="w-4 h-4" />{t("backToDirectory")}</Link>
    <div className="grid lg:grid-cols-[1.2fr_.8fr] gap-6 items-start">
      <article className="glass rounded-3xl border border-white/10 p-6 md:p-8"><div className="flex gap-5 items-center"><MentorPhoto mentorId={mentor.id} className="w-24 h-24 rounded-3xl object-cover bg-slate-800" /><div><h1 className="text-2xl md:text-3xl font-bold text-white">{mentor.display_name}</h1><p className="text-sm text-slate-400 mt-2 flex items-center gap-2"><Globe2 className="w-4 h-4" />{mentor.timezone}</p></div></div><p className="leading-7 text-slate-300 mt-7 whitespace-pre-wrap">{mentor.bio || t("noBio")}</p>
        <h2 className="font-semibold text-white mt-8 mb-3">{t("offerings")}</h2><div className="space-y-3">{mentor.offerings.map((item) => <button key={item.id} type="button" onClick={() => { setOfferId(item.id); setSlotId(""); setSlots([]); setError(""); setRequestId(""); }} className={`w-full text-start rounded-2xl border p-4 transition ${item.id === offerId ? "border-brand-400/50 bg-brand-500/10" : "border-white/10 bg-slate-950/30 hover:bg-white/5"}`}><span className="flex flex-wrap items-center justify-between gap-2"><strong className="text-white">{label(item.title_en, item.title_ar)}</strong><span className="text-brand-300">{formatMinorCurrency(item.price_minor, item.currency, locale)}</span></span><span className="text-xs text-slate-400 mt-2 flex flex-wrap gap-3"><span><Clock3 className="inline w-3.5 h-3.5 me-1" />{t("minutes", { count: item.duration_minutes })}</span><span>{item.modality === "mentor_external" ? t("external") : t("coordinated")}</span>{item.specialty && <span>{label(item.specialty.name_en, item.specialty.name_ar)}</span>}</span>{(item.description_en || item.description_ar) && <span className="block text-sm text-slate-400 mt-3">{label(item.description_en || "", item.description_ar || "")}</span>}</button>)}</div></article>
      <aside className="glass rounded-3xl border border-white/10 p-6 sticky top-20"><div className="flex items-center gap-2 text-brand-300 mb-2"><CalendarDays className="w-5 h-5" /><h2 className="text-lg font-semibold text-white">{t("bookConsultation")}</h2></div><p className="text-sm text-slate-400 mb-5">{t("availabilityWindow")}</p><label htmlFor="mentor-slot" className="block text-sm text-slate-300 mb-2">{t("availableTimes")}</label><select id="mentor-slot" value={slotId} onChange={(event) => { setSlotId(event.target.value); setRequestId(""); }} className="w-full bg-slate-950 border border-white/10 rounded-xl px-3 py-3 text-sm text-white"><option value="">{slots.length ? t("chooseTime") : t("noSlots")}</option>{slots.map((item) => <option key={item.id} value={item.id}>{formatDate(item.start_at, locale, item.timezone)} · {item.timezone}</option>)}</select><p className="text-xs leading-5 text-slate-500 mt-3">{t("timezoneNotice", { timezone: mentor.timezone })}</p>{offer?.modality === "mentor_external" && <p className="text-xs leading-5 text-amber-300/90 mt-3">{t("externalNotice")}</p>}
        <button disabled={!slotId || saving} onClick={() => void book()} className="w-full rounded-xl bg-brand-500 hover:bg-brand-400 disabled:opacity-50 disabled:cursor-not-allowed text-white font-semibold py-3 mt-5">{saving ? t("booking") : t("confirmBooking")}</button>{error && <p role="alert" className="text-sm text-rose-300 mt-3">{error}</p>}{message && <div role="status" className="text-sm text-emerald-300 mt-3">{message} <Link className="underline" href={withLocale("/dashboard/mentors/bookings", locale)}>{t("myBookings")}</Link></div>}<p className="text-xs text-slate-500 mt-5">{t("noPaymentNotice")}</p></aside>
    </div>
  </main>;
}
