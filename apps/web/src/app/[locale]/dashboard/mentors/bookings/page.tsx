import MyMentorBookings from "../MyMentorBookings";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false } };

export default function MentorBookingsPage() { return <MyMentorBookings />; }
