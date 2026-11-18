import { parseRangeSearch, type RangePreset, type RangeSearch } from "@/lib/range.ts";

export const HISTORY_VIEWS = [
  { id: "charts", label: "Charts" },
  { id: "login-items", label: "Login items" },
  { id: "disk", label: "Disk" },
] as const;

export type HistoryView = (typeof HISTORY_VIEWS)[number]["id"];

/** Everything History keeps in the URL, so a view can be restored and linked to. */
export type HistorySearch = RangeSearch & { view?: HistoryView; app?: string };

function isView(value: unknown): value is HistoryView {
  return HISTORY_VIEWS.some((view) => view.id === value);
}

/** Keeps only valid values from untrusted search params. */
export function parseHistorySearch(raw: Record<string, unknown>): HistorySearch {
  const app = typeof raw.app === "string" || typeof raw.app === "number" ? String(raw.app) : "";
  return {
    ...parseRangeSearch(raw),
    ...(isView(raw.view) ? { view: raw.view } : {}),
    ...(app === "" ? {} : { app }),
  };
}

function kept(search: HistorySearch): Pick<HistorySearch, "view" | "app"> {
  return {
    ...(search.view === undefined ? {} : { view: search.view }),
    ...(search.app === undefined ? {} : { app: search.app }),
  };
}

export function withPreset(search: HistorySearch, preset: RangePreset): HistorySearch {
  return { ...kept(search), preset };
}

export function withRange(search: HistorySearch, from: number, to: number): HistorySearch {
  return { ...kept(search), from, to };
}

export function withView(search: HistorySearch, view: HistoryView): HistorySearch {
  return { ...search, view };
}

export function withApp(search: HistorySearch, app: string | undefined): HistorySearch {
  const { app: _previous, ...rest } = search;
  return app === undefined ? rest : { ...rest, app };
}
