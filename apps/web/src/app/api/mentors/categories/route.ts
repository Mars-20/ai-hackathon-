import { NextResponse } from "next/server";
import { getRequestUserClient } from "@/lib/supabase/server";
import { publicError } from "@/lib/mentors/queries";

export async function GET(_request: Request) {
  const client = await getRequestUserClient();
  const { data: { user } } = await client.auth.getUser();
  if (!user) return NextResponse.json(publicError(401, "UNAUTHORIZED", "Authentication required"), { status: 401 });
  const [{ data: categories, error: categoryError }, { data: specialties, error: specialtyError }] = await Promise.all([
    client.from("mentor_categories").select("id,slug,name_en,name_ar,sort_order").order("sort_order", { ascending: true }),
    client.from("mentor_specialties").select("id,category_id,slug,name_en,name_ar,sort_order").order("sort_order", { ascending: true }),
  ]);
  if (categoryError || specialtyError) return NextResponse.json(publicError(500, "TAXONOMY_UNAVAILABLE", "Mentor specialties are temporarily unavailable"), { status: 500 });
  const specialtyRows = Array.isArray(specialties) ? specialties : [];
  const result = (Array.isArray(categories) ? categories : []).map((category) => ({
    id: category.id,
    slug: category.slug,
    name_en: category.name_en,
    name_ar: category.name_ar,
    specialties: specialtyRows.filter((specialty) => specialty.category_id === category.id).map((item) => ({
      id: item.id, slug: item.slug, name_en: item.name_en, name_ar: item.name_ar,
    })),
  }));
  return NextResponse.json({ categories: result });
}
