import { describe, expect, it } from "vitest";
import { parseHistorySearch, withApp, withPreset, withRange, withView } from "./search.ts";

describe("parseHistorySearch", () => {
  it("keeps a valid range, view and app", () => {
    expect(
      parseHistorySearch({
        from: 1_800_000_000_000,
        to: 1_800_000_600_000,
        view: "disk",
        app: "Safari",
      }),
    ).toEqual({ from: 1_800_000_000_000, to: 1_800_000_600_000, view: "disk", app: "Safari" });
  });

  it("drops anything invalid", () => {
    expect(parseHistorySearch({ preset: "2y", view: "nope", app: "", from: "x" })).toEqual({});
    expect(parseHistorySearch({ preset: "7d", app: 1234 })).toEqual({ preset: "7d", app: "1234" });
  });
});

describe("search updates", () => {
  const base = { preset: "7d", view: "charts", app: "Safari" } as const;

  it("a preset replaces fixed bounds and a range replaces the preset", () => {
    expect(withPreset({ from: 1, to: 2, app: "Safari" }, "1h")).toEqual({
      preset: "1h",
      app: "Safari",
    });
    expect(withRange(base, 10, 20)).toEqual({ from: 10, to: 20, view: "charts", app: "Safari" });
  });

  it("sets and clears the view and the isolated app", () => {
    expect(withView(base, "disk").view).toBe("disk");
    expect(withApp(base, undefined)).toEqual({ preset: "7d", view: "charts" });
    expect(withApp({}, "Xcode")).toEqual({ app: "Xcode" });
  });
});
