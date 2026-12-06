"use client";

import { useEffect, useState } from "react";
import { UserRound } from "lucide-react";

export default function MentorPhoto({ mentorId, alt = "", className }: { mentorId: string; alt?: string; className: string }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    let active = true;
    void fetch(`/api/mentors/${encodeURIComponent(mentorId)}/photo`).then(async (response) => {
      if (!response.ok) return null;
      const body = await response.json();
      return typeof body.url === "string" ? body.url : null;
    }).then((value) => { if (active && value) setUrl(value); }).catch(() => undefined);
    return () => { active = false; };
  }, [mentorId]);
  // eslint-disable-next-line @next/next/no-img-element -- The image URL is a short-lived signed URL returned by an authenticated endpoint.
  return url ? <img src={url} alt={alt} className={className} /> : <div aria-hidden="true" className={`${className} flex items-center justify-center text-slate-500`}><UserRound className="w-7 h-7" /></div>;
}
