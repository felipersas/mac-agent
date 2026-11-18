export const REPORT_VIEWS = [
  { id: "reports", label: "Reports" },
  { id: "anomalies", label: "Anomalies" },
] as const;

export type ReportsView = (typeof REPORT_VIEWS)[number]["id"];

export interface ReportsSearch {
  view?: ReportsView;
  /** The report open in the viewer. */
  report?: string;
}

export function parseReportsSearch(raw: Record<string, unknown>): ReportsSearch {
  return {
    ...(raw.view === "anomalies" ? { view: "anomalies" as const } : {}),
    ...(typeof raw.report === "string" && raw.report !== "" ? { report: raw.report } : {}),
  };
}
