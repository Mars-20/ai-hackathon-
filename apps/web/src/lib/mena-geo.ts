// apps/web/src/lib/mena-geo.ts
export const MENA_ISO = ["AE", "SA", "EG", "QA", "KW", "BH", "OM", "JO"] as const;

function fold(s: string): string {
  return s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/[\u064B-\u0652]/g, "")
    .replace(/\u0640/g, "");
}

const SYNONYMS: Readonly<Record<string, { iso: string; city?: string }>> = {
  // fold() is applied to keys at lookup time; keys below are pre-folded forms
  "مصر": { iso: "EG" }, "masr": { iso: "EG" }, "misr": { iso: "EG" }, "egypt": { iso: "EG" },
  "القاهره": { iso: "EG", city: "Cairo" }, "cairo": { iso: "EG", city: "Cairo" },
  "السعوديه": { iso: "SA" }, "saudi": { iso: "SA" }, "ksa": { iso: "SA" },
  "الرياض": { iso: "SA", city: "Riyadh" }, "riyadh": { iso: "SA", city: "Riyadh" },
  "جده": { iso: "SA", city: "Jeddah" }, "jeddah": { iso: "SA", city: "Jeddah" },
  "الامارات": { iso: "AE" }, "emirates": { iso: "AE" }, "uae": { iso: "AE" },
  "دبي": { iso: "AE", city: "Dubai" }, "dubai": { iso: "AE", city: "Dubai" },
  "الدوحه": { iso: "QA", city: "Doha" }, "doha": { iso: "QA", city: "Doha" }, "qatar": { iso: "QA" },
  "الكويت": { iso: "KW" }, "kuwait": { iso: "KW" },
  "المنامه": { iso: "BH", city: "Manama" }, "manama": { iso: "BH" }, "bahrain": { iso: "BH" },
  "مسقط": { iso: "OM", city: "Muscat" }, "muscat": { iso: "OM" }, "oman": { iso: "OM" },
  "عمان": { iso: "JO", city: "Amman" }, "amman": { iso: "JO" }, "jordan": { iso: "JO" },
  "mena": { iso: "MENA" }, "middle east": { iso: "MENA" }, "arabic": { iso: "MENA" }, "عربي": { iso: "MENA" },
};

export const CITY_GAZETTEER = {
  Riyadh: { iso: "SA", bbox: [24.6, 46.65, 24.72, 46.75] as [number, number, number, number] },
  Jeddah: { iso: "SA", bbox: [21.45, 39.15, 21.6, 39.3] as [number, number, number, number] },
  Dubai: { iso: "AE", bbox: [25.05, 55.1, 25.35, 55.45] as [number, number, number, number] },
  Cairo: { iso: "EG", bbox: [29.95, 31.15, 30.1, 31.4] as [number, number, number, number] },
  Doha: { iso: "QA", bbox: [25.2, 51.45, 25.35, 51.6] as [number, number, number, number] },
} as const;

export function normalizeGeoToken(s: string): string {
  return fold(s);
}

export function deriveScope(audience: string): { countries: string[]; cities: string[]; inMena: boolean; hasGeo: boolean } {
  const folded = fold(audience);
  const countries = new Set<string>();
  const cities = new Set<string>();
  for (const [key, v] of Object.entries(SYNONYMS)) {
    if (folded.includes(key)) {
      if (v.iso === "MENA") { for (const iso of MENA_ISO) countries.add(iso); }
      else countries.add(v.iso);
      if (v.city && CITY_GAZETTEER[v.city as keyof typeof CITY_GAZETTEER]) cities.add(v.city);
    }
  }
  const list = [...countries].filter((c) => (MENA_ISO as readonly string[]).includes(c));
  return { countries: list, cities: [...cities], inMena: list.length > 0, hasGeo: countries.size > 0 };
}
