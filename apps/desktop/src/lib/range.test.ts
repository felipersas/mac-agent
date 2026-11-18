import { describe, expect, it } from "vitest";
import { activePreset, parseRangeSearch, resolveRange } from "./range.ts";

const NOW = 1_800_000_000_000;

describe("range", () => {
  it("parses presets and fixed bounds from URL params", () => {
    expect(parseRangeSearch({ preset: "7d" })).toEqual({ preset: "7d" });
    expect(parseRangeSearch({ from: "1000000", to: "2000000" })).toEqual({
      from: 1_000_000,
      to: 2_000_000,
    });
  });

  it("drops invalid input instead of failing", () => {
    expect(parseRangeSearch({ preset: "2y" })).toEqual({});
    expect(parseRangeSearch({ from: 5000, to: 4000 })).toEqual({});
    expect(parseRangeSearch({ from: "abc", to: 9_000_000, preset: "1h" })).toEqual({
      preset: "1h",
    });
  });

  it("resolves presets against the clock and keeps fixed bounds", () => {
    expect(resolveRange({}, NOW)).toEqual({ fromMs: NOW - 86_400_000, toMs: NOW });
    expect(resolveRange({ preset: "1h" }, NOW)).toEqual({ fromMs: NOW - 3_600_000, toMs: NOW });
    expect(resolveRange({ from: 10, to: 20 }, NOW)).toEqual({ fromMs: 10, toMs: 20 });
  });

  it("reports which preset is active", () => {
    expect(activePreset({})).toBe("24h");
    expect(activePreset({ preset: "30d" })).toBe("30d");
    expect(activePreset({ from: 1, to: 2 })).toBeNull();
  });
});
