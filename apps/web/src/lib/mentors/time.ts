export class MentorTimeResolutionError extends Error {
  readonly code: "INVALID_LOCAL_TIME" | "INVALID_TIMEZONE" | "NONEXISTENT_LOCAL_TIME" | "AMBIGUOUS_LOCAL_TIME" | "INVALID_UTC_OFFSET";
  readonly choices?: number[];

  constructor(
    code: MentorTimeResolutionError["code"],
    choices?: number[],
  ) {
    super(code);
    this.name = "MentorTimeResolutionError";
    this.code = code;
    this.choices = choices;
  }
}

type LocalParts = { year: number; month: number; day: number; hour: number; minute: number; second: number };

function formatter(timezone: string) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    });
  } catch {
    throw new MentorTimeResolutionError("INVALID_TIMEZONE");
  }
}

function partsAt(instant: number, format: Intl.DateTimeFormat): LocalParts {
  const values = Object.fromEntries(
    format.formatToParts(new Date(instant)).map((part) => [part.type, part.value]),
  );
  return {
    year: Number(values.year),
    month: Number(values.month),
    day: Number(values.day),
    hour: Number(values.hour),
    minute: Number(values.minute),
    second: Number(values.second),
  };
}

function sameParts(left: LocalParts, right: LocalParts): boolean {
  return left.year === right.year && left.month === right.month && left.day === right.day &&
    left.hour === right.hour && left.minute === right.minute && left.second === right.second;
}

function offsetAt(instant: number, format: Intl.DateTimeFormat): number {
  const local = partsAt(instant, format);
  return (Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute, local.second) - instant) / 60_000;
}

export function resolveMentorLocalTime(
  localStart: string,
  timezone: string,
  selectedOffsetMinutes?: number,
): { startAt: string; offsetMinutes: number; choices: number[] } {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localStart);
  if (!match) throw new MentorTimeResolutionError("INVALID_LOCAL_TIME");
  const target: LocalParts = {
    year: Number(match[1]), month: Number(match[2]), day: Number(match[3]),
    hour: Number(match[4]), minute: Number(match[5]), second: Number(match[6] ?? 0),
  };
  const naive = Date.UTC(target.year, target.month - 1, target.day, target.hour, target.minute, target.second);
  if (target.year < 1970 || target.year > 2200 || sameParts(partsAt(naive, new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })), target) === false) {
    throw new MentorTimeResolutionError("INVALID_LOCAL_TIME");
  }
  const format = formatter(timezone);
  const offsets = new Set<number>();
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    offsets.add(offsetAt(naive + hours * 60 * 60_000, format));
  }
  const candidates = [...offsets].flatMap((offsetMinutes) => {
    const instant = naive - offsetMinutes * 60_000;
    return sameParts(partsAt(instant, format), target) ? [{ instant, offsetMinutes }] : [];
  }).sort((a, b) => a.offsetMinutes - b.offsetMinutes);
  const choices = [...new Set(candidates.map((candidate) => candidate.offsetMinutes))].sort((a, b) => a - b);
  if (candidates.length === 0) throw new MentorTimeResolutionError("NONEXISTENT_LOCAL_TIME");
  if (selectedOffsetMinutes !== undefined) {
    const selected = candidates.find((candidate) => candidate.offsetMinutes === selectedOffsetMinutes);
    if (!selected) throw new MentorTimeResolutionError("INVALID_UTC_OFFSET", choices);
    return { startAt: new Date(selected.instant).toISOString(), offsetMinutes: selected.offsetMinutes, choices };
  }
  if (candidates.length > 1) throw new MentorTimeResolutionError("AMBIGUOUS_LOCAL_TIME", choices);
  return { startAt: new Date(candidates[0]!.instant).toISOString(), offsetMinutes: candidates[0]!.offsetMinutes, choices };
}
