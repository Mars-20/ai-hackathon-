import { NextResponse } from "next/server";
import { mentorAdminErrorResponse, requirePlatformAdmin } from "@/lib/mentors/admin";

export async function GET(_request: Request) {
  try {
    const { service } = await requirePlatformAdmin();
    const [{ data: categories, error: categoriesError }, { data: specialties, error: specialtiesError }] = await Promise.all([
      service.from("mentor_categories").select("id,slug,name_en,name_ar,sort_order,archived_at").order("sort_order", { ascending: true }),
      service.from("mentor_specialties").select("id,category_id,slug,name_en,name_ar,sort_order,archived_at").order("sort_order", { ascending: true }),
    ]);
    if (categoriesError || specialtiesError) return NextResponse.json({ error: "Mentor taxonomy is temporarily unavailable", code: "TAXONOMY_UNAVAILABLE" }, { status: 500 });
    const children = Array.isArray(specialties) ? specialties : [];
    const result = (Array.isArray(categories) ? categories : []).map((category) => ({
      id: category.id, slug: category.slug, name_en: category.name_en, name_ar: category.name_ar,
      archived_at: category.archived_at,
      specialties: children.filter((specialty) => specialty.category_id === category.id).map((specialty) => ({
        id: specialty.id, category_id: specialty.category_id, slug: specialty.slug,
        name_en: specialty.name_en, name_ar: specialty.name_ar, archived_at: specialty.archived_at,
      })),
    }));
    return NextResponse.json({ categories: result });
  } catch (error) {
    const response = mentorAdminErrorResponse(error);
    return NextResponse.json(response.body, { status: response.status });
  }
}
