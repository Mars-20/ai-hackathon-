import "server-only";

export const MENTOR_PUBLIC_SELECT =
  "id,slug,display_name,bio,timezone,revision,mentor_offerings!inner(id,category_id,specialty_id,title_en,title_ar,description_en,description_ar,duration_minutes,price_minor,currency,modality,revision,mentor_categories(id,slug,name_en,name_ar),mentor_specialties(id,slug,name_en,name_ar))";

export function escapeIlike(value: string): string {
  return value.replace(/[\\%_,().]/g, "\\$&");
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null
    ? (value as Record<string, unknown>)
    : null;
}

function safeTaxonomy(value: unknown) {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: row.id,
    slug: row.slug,
    name_en: row.name_en,
    name_ar: row.name_ar,
  };
}

export function safeOffering(value: unknown) {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: row.id,
    category_id: row.category_id,
    specialty_id: row.specialty_id,
    title_en: row.title_en,
    title_ar: row.title_ar,
    description_en: row.description_en,
    description_ar: row.description_ar,
    duration_minutes: row.duration_minutes,
    price_minor: row.price_minor,
    currency: row.currency,
    modality: row.modality,
    revision: row.revision,
    category: safeTaxonomy(row.mentor_categories),
    specialty: safeTaxonomy(row.mentor_specialties),
  };
}

export function safeMentor(value: unknown) {
  const row = asRecord(value);
  if (!row) return null;
  const rawOffers = Array.isArray(row.mentor_offerings)
    ? row.mentor_offerings
    : [];
  const offerings = rawOffers.map(safeOffering).filter(Boolean);
  const startingPrices = Object.values(
    offerings.reduce<Record<string, { currency: string; price_minor: number }>>(
      (result, offering) => {
        if (!offering) return result;
        const currency = String(offering.currency);
        const price = Number(offering.price_minor);
        const current = result[currency];
        if (!current || price < current.price_minor) {
          result[currency] = { currency, price_minor: price };
        }
        return result;
      },
      {},
    ),
  );
  return {
    id: row.id,
    slug: row.slug,
    display_name: row.display_name,
    bio: row.bio,
    timezone: row.timezone,
    photo_url: `/api/mentors/${encodeURIComponent(String(row.id))}/photo`,
    offerings,
    starting_prices: startingPrices,
  };
}

export function safeSlot(value: unknown) {
  const row = asRecord(value);
  if (!row) return null;
  return {
    id: row.id,
    mentor_id: row.mentor_id,
    offering_id: row.offering_id,
    start_at: row.start_at,
    end_at: row.end_at,
    timezone: row.timezone,
    revision: row.revision,
  };
}

export function publicError(status: number, code: string, message: string) {
  return { error: message, code, status };
}
