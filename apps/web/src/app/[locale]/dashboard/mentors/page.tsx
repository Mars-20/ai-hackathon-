import MentorDirectory from "./MentorDirectory";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

type SearchParams = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => Array.isArray(value) ? value[0] ?? "" : value ?? "";

export default async function MentorsPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  return <MentorDirectory initialFilters={{
    query: one(params.q), category: one(params.category_id), specialty: one(params.specialty_id),
    modality: one(params.modality), page: Math.max(1, Number.parseInt(one(params.page), 10) || 1),
  }} />;
}
