import { describe, expect, it } from "vitest";
import { readChartTheme, type StyleSource } from "./chart-theme.ts";

function source(values: Record<string, string>): StyleSource {
  return { getPropertyValue: (name) => values[name] ?? "" };
}

const DARK = {
  "--text": " white ",
  "--text-muted": "grey",
  "--border": "line",
  "--surface-2": "panel",
  "--ok": "green",
  "--warn": "amber",
  "--crit": "red",
  "--font-sans": "Inter",
  ...Object.fromEntries(
    Array.from({ length: 8 }, (_, index) => [`--chart-${index + 1}`, `c${index + 1}`]),
  ),
};

describe("readChartTheme", () => {
  it("takes every color from the tokens", () => {
    const theme = readChartTheme(source(DARK));
    expect(theme.palette).toEqual(["c1", "c2", "c3", "c4", "c5", "c6", "c7", "c8"]);
    expect(theme.text).toBe("white");
    expect(theme.crit).toBe("red");
  });

  it("follows a token change, as on a theme switch", () => {
    const light = readChartTheme(source({ ...DARK, "--text": "black", "--chart-1": "navy" }));
    expect(light.text).toBe("black");
    expect(light.palette[0]).toBe("navy");
  });
});
