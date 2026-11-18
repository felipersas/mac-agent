import { useNavigate, useSearch } from "@tanstack/react-router";
import { useCallback, useMemo } from "react";
import { Page } from "@/components/page.tsx";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import { resolveRange, type TimeRange } from "@/lib/range.ts";
import { useNow } from "@/lib/use-now.ts";
import { Breakdown } from "./breakdown.tsx";
import { ChartStack } from "./chart-stack.tsx";
import { DiskUsage } from "./disk-usage.tsx";
import { LoginItems } from "./login-items.tsx";
import { RangePicker } from "./range-picker.tsx";
import {
  HISTORY_VIEWS,
  type HistoryView,
  withApp,
  withPreset,
  withRange,
  withView,
} from "./search.ts";

/** How consumption evolved: synchronized charts, who caused it, and what starts on login. */
export function HistoryPage() {
  const search = useSearch({ from: "/history" });
  const navigate = useNavigate({ from: "/history" });
  const now = useNow(60_000);
  const range = useMemo(() => resolveRange(search, now), [search, now]);
  const view = search.view ?? "charts";

  const zoom = useCallback(
    (selected: TimeRange) =>
      void navigate({ search: (prev) => withRange(prev, selected.fromMs, selected.toMs) }),
    [navigate],
  );

  return (
    <Page title="History">
      <Tabs
        value={view}
        onValueChange={(next) =>
          void navigate({ search: (prev) => withView(prev, next as HistoryView) })
        }
        className="gap-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <TabsList variant="line" className="group-data-[orientation=horizontal]/tabs:h-7">
            {HISTORY_VIEWS.map((entry) => (
              <TabsTrigger key={entry.id} value={entry.id}>
                {entry.label}
              </TabsTrigger>
            ))}
          </TabsList>
          {view === "charts" ? (
            <RangePicker
              search={search}
              range={range}
              onPreset={(preset) => void navigate({ search: (prev) => withPreset(prev, preset) })}
              onCustom={(from, to) =>
                void navigate({ search: (prev) => withRange(prev, from, to) })
              }
            />
          ) : null}
        </div>
        <TabsContent value="charts" className="flex flex-col gap-4">
          <ChartStack range={range} app={search.app} onBrush={zoom} />
          <Breakdown
            range={range}
            app={search.app}
            onIsolate={(app) => void navigate({ search: (prev) => withApp(prev, app) })}
          />
        </TabsContent>
        <TabsContent value="login-items">
          <LoginItems />
        </TabsContent>
        <TabsContent value="disk">
          <DiskUsage />
        </TabsContent>
      </Tabs>
    </Page>
  );
}
