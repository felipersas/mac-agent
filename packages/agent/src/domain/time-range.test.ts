import { describe, expect, it } from "vitest";
import { resolveTimeRange } from "./time-range.ts";

const TZ = "America/Sao_Paulo"; // UTC-3, no DST
// Wednesday 2026-11-18 14:30 local.
const NOW = Date.UTC(2026, 10, 18, 17, 30);

function local(expression: string, timeZone = TZ): [string, string] | string {
  const result = resolveTimeRange(expression, NOW, timeZone);
  return result.ok ? [result.range.fromLocal, result.range.toLocal] : result.message;
}

describe("resolveTimeRange", () => {
  it.each([
    ["last 2 hours", ["2026-11-18 12:30", "2026-11-18 14:30"]],
    ["last hour", ["2026-11-18 13:30", "2026-11-18 14:30"]],
    ["past 30 minutes", ["2026-11-18 14:00", "2026-11-18 14:30"]],
    ["last 7 days", ["2026-11-11 14:30", "2026-11-18 14:30"]],
    ["last week", ["2026-11-11 14:30", "2026-11-18 14:30"]],
    ["now", ["2026-11-18 14:20", "2026-11-18 14:30"]],
    ["today", ["2026-11-18 00:00", "2026-11-18 14:30"]],
    ["yesterday", ["2026-11-17 00:00", "2026-11-18 00:00"]],
    ["2 days ago", ["2026-11-16 00:00", "2026-11-17 00:00"]],
    ["yesterday afternoon", ["2026-11-17 12:00", "2026-11-17 18:00"]],
    ["this morning", ["2026-11-18 06:00", "2026-11-18 12:00"]],
    ["last night", ["2026-11-17 22:00", "2026-11-18 06:00"]],
    ["Yesterday 15:00-16:00", ["2026-11-17 15:00", "2026-11-17 16:00"]],
    ["yesterday from 3pm to 4:30pm", ["2026-11-17 15:00", "2026-11-17 16:30"]],
    ["yesterday at 3pm", ["2026-11-17 15:00", "2026-11-17 16:00"]],
    ["2026-11-10 09:00-12:00", ["2026-11-10 09:00", "2026-11-10 12:00"]],
    ["2026-11-10", ["2026-11-10 00:00", "2026-11-11 00:00"]],
    ["2026-11-17T15:00/2026-11-17T16:00", ["2026-11-17 15:00", "2026-11-17 16:00"]],
    ["2026-11-17T18:00:00Z/2026-11-17T19:00:00Z", ["2026-11-17 15:00", "2026-11-17 16:00"]],
  ])("%s", (expression, expected) => {
    expect(local(expression)).toEqual(expected);
  });

  it("echoes exact instants and the zone", () => {
    const result = resolveTimeRange("yesterday 15:00-16:00", NOW, TZ);
    expect(result).toMatchObject({
      ok: true,
      range: {
        fromMs: Date.UTC(2026, 10, 17, 18, 0),
        toMs: Date.UTC(2026, 10, 17, 19, 0),
        timeZone: TZ,
      },
    });
  });

  it("uses the given zone's midnight, across a DST change too", () => {
    expect(local("today", "Asia/Tokyo")).toEqual(["2026-11-19 00:00", "2026-11-19 02:30"]);
    // New York left DST on 2026-11-01; the day before had 25 hours.
    const result = resolveTimeRange("2026-11-01", NOW, "America/New_York");
    expect(result.ok && result.range.toMs - result.range.fromMs).toBe(25 * 3_600_000);
  });

  it("clamps to now and rejects the future or nonsense with guidance", () => {
    expect(local("today afternoon")).toEqual(["2026-11-18 12:00", "2026-11-18 14:30"]);
    expect(local("today evening")).toMatch(/future/);
    expect(local("when it was slow")).toMatch(/Could not understand/);
    expect(local("yesterday 16:00-15:00")).toMatch(/empty/);
  });
});
