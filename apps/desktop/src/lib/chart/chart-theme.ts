import { useEffect, useState } from "react";

/** Anything that resolves CSS variables; `getComputedStyle(...)` in the app. */
export interface StyleSource {
  getPropertyValue(name: string): string;
}

export interface ChartTheme {
  readonly palette: readonly string[];
  readonly text: string;
  readonly textMuted: string;
  readonly border: string;
  readonly surface: string;
  readonly ok: string;
  readonly warn: string;
  readonly crit: string;
  readonly fontFamily: string;
}

export const PALETTE_SIZE = 8;

/** Builds the chart colors from the design tokens, so charts never drift from the UI. */
export function readChartTheme(source: StyleSource): ChartTheme {
  const token = (name: string) => source.getPropertyValue(name).trim();
  return {
    palette: Array.from({ length: PALETTE_SIZE }, (_, index) => token(`--chart-${index + 1}`)),
    text: token("--text"),
    textMuted: token("--text-muted"),
    border: token("--border"),
    surface: token("--surface-2"),
    ok: token("--ok"),
    warn: token("--warn"),
    crit: token("--crit"),
    fontFamily: token("--font-sans") || "sans-serif",
  };
}

function readDocumentTheme(): ChartTheme {
  return readChartTheme(getComputedStyle(document.documentElement));
}

/** The current chart theme; rebuilt whenever `<html data-theme>` changes. */
export function useChartTheme(): ChartTheme {
  const [theme, setTheme] = useState(readDocumentTheme);
  useEffect(() => {
    const observer = new MutationObserver(() => setTheme(readDocumentTheme()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme"],
    });
    return () => observer.disconnect();
  }, []);
  return theme;
}
