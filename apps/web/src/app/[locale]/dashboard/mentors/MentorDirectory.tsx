"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { Search, CalendarDays, UserRound, SlidersHorizontal, ArrowLeft } from "lucide-react";
import { withLocale, type AppLocale } from "@/lib/i18n-path";
import MentorPhoto from "./MentorPhoto";
import { formatMinorCurrency } from "@/lib/mentors/money";

type Offer = { id: string; title_en: string; title_ar: string; duration_minutes: number; price_minor: number; currency: string; modality: string; category?: { id: string; name_en: string; name_ar: string } | null; specialty?: { id: string; name_en: string; name_ar: string } | null };
type Mentor = { id: string; slug: string; display_name: string; bio: string | null; timezone: string; photo_url: string; offerings: Offer[]; starting_prices: { currency: string; price_minor: number }[] };
type Category = { id: string; name_en: string; name_ar: string; specialties: { id: string; name_en: string; name_ar: string }[] };

type InitialFilters = { query: string; category: string; specialty: string; modality: string; page: number };

export default function MentorDirectory({ initialFilters }: { initialFilters: InitialFilters }) {
  const locale = useLocale() as AppLocale;
  const t = useTranslations("mentors");
  const tShared = useTranslations("shared.actions");
  const [mentors, setMentors] = useState<Mentor[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [query, setQuery] = useState(initialFilters.query);
  const [category, setCategory] = useState(initialFilters.category);
  const [specialty, setSpecialty] = useState(initialFilters.specialty);
  const [modality, setModality] = useState(initialFilters.modality);
  const [page, setPage] = useState(initialFilters.page);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const categoryLabel = (item: { name_en: string; name_ar: string }) => locale === "ar" ? item.name_ar : item.name_en;
  const specialties = useMemo(() => categories.find((item) => item.id === category)?.specialties ?? [], [categories, category]);

  useEffect(() => {
    void fetch("/api/mentors/categories").then(async (res) => { if (res.ok) setCategories((await res.json()).categories ?? []); });
  }, []);

  useEffect(() => {
    const params = new URLSearchParams();
    if (query) params.set("q", query);
    if (category) params.set("category_id", category);
    if (specialty) params.set("specialty_id", specialty);
    if (modality) params.set("modality", modality);
    if (page > 1) params.set("page", String(page));
    const suffix = params.size ? `?${params}` : "";
    window.history.replaceState(null, "", `${window.location.pathname}${suffix}`);
  }, [query, category, specialty, modality, page]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoading(true); setError(false);
      const params = new URLSearchParams();
      if (query.trim()) params.set("q", query.trim());
      if (category) params.set("category_id", category);
      if (specialty) params.set("specialty_id", specialty);
      if (modality) params.set("modality", modality);
      params.set("page", String(page));
      try {
        const response = await fetch(`/api/mentors?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("directory unavailable");
        const body = await response.json(); setMentors(body.mentors ?? []); setTotal(Number(body.total ?? 0));
      } catch (caught) { if (!(caught instanceof DOMException && caught.name === "AbortError")) setError(true); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    }, 180);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, category, specialty, modality, page]);

  const hasActiveFilter = Boolean(query.trim() || category || specialty || modality || page > 1);

  return <main className="container-app min-h-dvh pt-24 pb-16" dir={locale === "ar" ? "rtl" : "ltr"}>
    <Link href={withLocale("/dashboard", locale)} className="mb-5 inline-flex min-h-11 items-center gap-2 text-sm text-slate-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-400"><ArrowLeft className="w-4 h-4" />{tShared("backToDashboard")}</Link>
    <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
      <div><p className="text-xs uppercase tracking-[.2em] text-brand-400 mb-2">{t("eyebrow")}</p><h1 className="text-3xl font-bold text-white">{t("directoryTitle")}</h1><p className="text-slate-400 mt-2 max-w-2xl">{t("directoryIntro")}</p></div>
      <Link href={withLocale("/dashboard/mentors/bookings", locale)} className="glass glass-hover px-4 py-2.5 rounded-xl text-sm text-slate-200 flex items-center gap-2"><CalendarDays className="w-4 h-4 text-brand-400" />{t("myBookings")}</Link>
    </div>
    <section className="glass rounded-2xl border border-white/10 p-4 mb-7 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3" aria-label={t("filters")}>
      <label className="relative"><Search className="absolute start-3 top-3 w-4 h-4 text-slate-500" /><input aria-label={t("searchPlaceholder")} value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} placeholder={t("searchPlaceholder")} className="w-full bg-slate-950/60 border border-white/10 rounded-xl ps-10 pe-3 py-2.5 text-sm text-white" /></label>
      <label className="sr-only" htmlFor="mentor-category">{t("category")}</label><select id="mentor-category" value={category} onChange={(event) => { setCategory(event.target.value); setSpecialty(""); setPage(1); }} className="bg-slate-950/60 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-200"><option value="">{t("allCategories")}</option>{categories.map((item) => <option key={item.id} value={item.id}>{categoryLabel(item)}</option>)}</select>
      <label className="sr-only" htmlFor="mentor-specialty">{t("specialty")}</label><select id="mentor-specialty" value={specialty} onChange={(event) => { setSpecialty(event.target.value); setPage(1); }} disabled={!specialties.length} className="bg-slate-950/60 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-200 disabled:opacity-50"><option value="">{t("allSpecialties")}</option>{specialties.map((item) => <option key={item.id} value={item.id}>{categoryLabel(item)}</option>)}</select>
      <label className="sr-only" htmlFor="mentor-modality">{t("meetingType")}</label><select id="mentor-modality" value={modality} onChange={(event) => { setModality(event.target.value); setPage(1); }} className="bg-slate-950/60 border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-200"><option value="">{t("allMeetingTypes")}</option><option value="platform_coordinated">{t("coordinated")}</option><option value="mentor_external">{t("external")}</option></select>
    </section>
    <div className="flex items-center gap-2 text-xs text-slate-500 mb-4"><SlidersHorizontal className="w-3.5 h-3.5" />{t("resultsCount", { count: total })}</div>
    {loading ? <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{[0,1,2].map((item) => <div key={item} className="h-64 rounded-2xl bg-white/5 animate-pulse" />)}</div>
      : error ? <div role="alert" aria-live="assertive" className="glass rounded-2xl p-8 text-center text-rose-300">{t("loadError")}</div>
      : mentors.length === 0 ? <div className="glass rounded-2xl p-10 text-center"><UserRound className="w-9 h-9 mx-auto text-slate-600 mb-3" /><h2 className="text-white font-semibold">{t(hasActiveFilter ? "emptyTitle" : "catalogEmptyTitle")}</h2><p className="text-slate-400 text-sm mt-2">{t(hasActiveFilter ? "emptyDescription" : "catalogEmptyDescription")}</p></div>
      : <div className="grid md:grid-cols-2 xl:grid-cols-3 gap-4">{mentors.map((mentor) => {
        const firstOffer = mentor.offerings[0];
        return <article key={mentor.id} className="glass rounded-2xl border border-white/10 p-5 flex flex-col min-h-64">
          <div className="flex gap-4"><MentorPhoto mentorId={mentor.id} className="w-16 h-16 rounded-2xl object-cover bg-slate-800" /><div className="min-w-0"><h2 className="font-semibold text-white text-lg truncate">{mentor.display_name}</h2><p className="text-xs text-slate-500 mt-1">{firstOffer?.specialty ? categoryLabel(firstOffer.specialty) : t("mentor")}</p></div></div>
          <p className="text-sm text-slate-400 leading-6 mt-4 line-clamp-3">{mentor.bio || t("noBio")}</p>
          <div className="flex flex-wrap gap-2 mt-4">{mentor.starting_prices.map((price) => <span key={price.currency} className="text-xs px-2.5 py-1 rounded-full bg-brand-500/10 border border-brand-500/20 text-brand-300">{t("fromPrice", { price: formatMinorCurrency(price.price_minor, price.currency, locale) })}</span>)}<span className="text-xs px-2.5 py-1 rounded-full bg-white/5 text-slate-400">{firstOffer?.modality === "mentor_external" ? t("external") : t("coordinated")}</span></div>
          <Link href={withLocale(`/dashboard/mentors/${mentor.id}`, locale)} className="mt-auto pt-5 text-sm font-medium text-brand-300 hover:text-white">{t("viewMentor")} <span aria-hidden="true">{locale === "ar" ? "←" : "→"}</span></Link>
        </article>;
      })}</div>}
    {!loading && !error && total > 20 && <div className="flex items-center justify-center gap-3 mt-7"><button disabled={page <= 1} onClick={() => setPage((value) => Math.max(1, value - 1))} className="glass rounded-lg px-3 py-2 text-sm text-slate-300 disabled:opacity-40">{t("previous")}</button><span className="text-xs text-slate-500">{t("pageOf", { page, pages: Math.ceil(total / 20) })}</span><button disabled={page >= Math.ceil(total / 20)} onClick={() => setPage((value) => value + 1)} className="glass rounded-lg px-3 py-2 text-sm text-slate-300 disabled:opacity-40">{t("next")}</button></div>}
  </main>;
}
