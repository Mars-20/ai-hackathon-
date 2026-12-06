import { redirect } from "next/navigation";
import { getCachedAdminContext } from "@/lib/admin-dal";
import MentorManagement from "./MentorManagement";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function AdminMentorsPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const context = await getCachedAdminContext();
  if (context.tier !== "platform") redirect(`/${locale}/admin`);
  return <MentorManagement />;
}
