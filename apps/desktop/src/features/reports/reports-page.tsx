import { useNavigate, useSearch } from "@tanstack/react-router";
import { Page } from "@/components/page.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { AnomaliesView } from "./anomalies-view.tsx";
import { ReportsView } from "./reports-view.tsx";
import { REPORT_VIEWS, type ReportsView as View } from "./search.ts";

/** Reports written from recorded history, and the anomalies the app detected. */
export function ReportsPage() {
  const search = useSearch({ from: "/reports" });
  const navigate = useNavigate();
  const view = search.view ?? "reports";
  return (
    <Page
      title="Reports"
      actions={
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="View"
          value={view}
          onValueChange={(value) => {
            if (value !== "") {
              void navigate({
                to: "/reports",
                search: value === "anomalies" ? { view: value as View } : {},
              });
            }
          }}
        >
          {REPORT_VIEWS.map((item) => (
            <ToggleGroupItem key={item.id} value={item.id} className="h-7 px-2.5 text-xs">
              {item.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      }
    >
      {view === "anomalies" ? (
        <AnomaliesView />
      ) : (
        <ReportsView
          selectedId={search.report}
          onSelect={(report) =>
            void navigate({ to: "/reports", search: report === undefined ? {} : { report } })
          }
        />
      )}
    </Page>
  );
}
