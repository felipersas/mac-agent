import type { ClockPort } from "../ports/index.ts";

export const systemClock: ClockPort = {
  now: () => Date.now(),
  timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
};
