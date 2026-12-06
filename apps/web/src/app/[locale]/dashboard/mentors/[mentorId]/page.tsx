import MentorProfile from "../MentorProfile";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default async function MentorProfilePage({ params }: { params: Promise<{ mentorId: string }> }) {
  const { mentorId } = await params;
  return <MentorProfile mentorId={mentorId} />;
}
