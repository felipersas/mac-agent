import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const CSS = readFileSync(resolve(import.meta.dirname, "../src/styles/tokens.css"), "utf8");

type Tokens = Record<string, string>;

/** The variables declared by the rule whose selector contains `selector`. */
function themeTokens(selector: string): Tokens {
  const rule = [...CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)].find((match) =>
    match[1]?.includes(selector),
  );
  if (rule?.[2] === undefined) {
    throw new Error(`no rule for ${selector} in tokens.css`);
  }
  const tokens: Tokens = {};
  for (const [, name, value] of rule[2].matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    if (name !== undefined && value !== undefined) {
      tokens[name] = value.trim();
    }
  }
  return tokens;
}

function channel(hex: string, offset: number): number {
  const value = Number.parseInt(hex.slice(offset, offset + 2), 16) / 255;
  return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex)) {
    throw new Error(`expected a 6-digit hex color, got "${hex}"`);
  }
  return 0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5);
}

/** WCAG 2.x contrast ratio between two colors. */
function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((light ?? 0) + 0.05) / ((dark ?? 0) + 0.05);
}

const THEMES = {
  dark: themeTokens('[data-theme="dark"]'),
  light: themeTokens('[data-theme="light"]'),
};
const SURFACES = ["bg", "surface-1", "surface-2", "surface-3"];
const CHARTS = Array.from({ length: 8 }, (_, index) => `chart-${index + 1}`);

function color(tokens: Tokens, name: string): string {
  const value = tokens[name];
  if (value === undefined) {
    throw new Error(`missing token --${name}`);
  }
  return value;
}

describe("contrast of the design tokens", () => {
  it("defines the same tokens in both themes", () => {
    expect(Object.keys(THEMES.light).sort()).toEqual(Object.keys(THEMES.dark).sort());
    expect(CHARTS.every((name) => name in THEMES.dark)).toBe(true);
  });

  describe.each(Object.entries(THEMES))("%s theme", (_, tokens) => {
    it.each(["text", "text-muted"])("%s is AA on every surface (4.5:1)", (text) => {
      for (const surface of SURFACES) {
        const ratio = contrast(color(tokens, text), color(tokens, surface));
        expect(ratio, `${text} on ${surface}`).toBeGreaterThanOrEqual(4.5);
      }
    });

    it.each(["accent", "ok", "warn", "crit"])("%s is visible on the background (3:1)", (name) => {
      expect(contrast(color(tokens, name), color(tokens, "bg"))).toBeGreaterThanOrEqual(3);
    });

    it("label text on the accent is AA", () => {
      expect(contrast(color(tokens, "accent-fg"), color(tokens, "accent"))).toBeGreaterThanOrEqual(
        4.5,
      );
    });

    it("all 8 chart colors are visible on the background (3:1)", () => {
      for (const name of CHARTS) {
        const ratio = contrast(color(tokens, name), color(tokens, "bg"));
        expect(ratio, name).toBeGreaterThanOrEqual(3);
      }
    });

    it("chart colors are distinct from each other", () => {
      const values = CHARTS.map((name) => color(tokens, name).toLowerCase());
      expect(new Set(values).size).toBe(CHARTS.length);
    });
  });
});
