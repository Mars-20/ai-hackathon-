import type { SessionPhase } from "./types";

export function mergeSkips(
  prev: readonly SessionPhase[],
  incoming: SessionPhase | undefined,
): SessionPhase[] {
  if (incoming === undefined) {
    return [...prev];
  }
  return prev.includes(incoming) ? [...prev] : [...prev, incoming];
}
