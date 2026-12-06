import { describe, expect, it } from "vitest";
import { resolveMentorLocalTime } from "@/lib/mentors/time";

describe("mentor local availability time resolution", () => {
  it("rejects local wall times that do not exist during a daylight-saving jump", () => {
    expect(() => resolveMentorLocalTime("2026-03-08T02:30", "America/New_York")).toThrowError(expect.objectContaining({ code: "NONEXISTENT_LOCAL_TIME" }));
  });

  it("requires an explicit UTC offset when a daylight-saving fold makes a time ambiguous", () => {
    expect(() => resolveMentorLocalTime("2026-11-01T01:30", "America/New_York")).toThrowError(expect.objectContaining({ code: "AMBIGUOUS_LOCAL_TIME", choices: [-300, -240] }));
    expect(resolveMentorLocalTime("2026-11-01T01:30", "America/New_York", -300)).toMatchObject({ startAt: "2026-11-01T06:30:00.000Z", offsetMinutes: -300 });
  });

  it("resolves an unambiguous local time in the selected IANA timezone", () => {
    expect(resolveMentorLocalTime("2026-12-08T14:15", "Africa/Cairo")).toMatchObject({ startAt: "2026-12-08T12:15:00.000Z", offsetMinutes: 120 });
  });
});
