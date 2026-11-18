import { useMemo } from "react";
import { Page } from "@/components/page.tsx";
import { resolveRange } from "@/lib/range.ts";
import { useNow } from "@/lib/use-now.ts";
import { DaySummary } from "./day-summary.tsx";
import { LiveGauges } from "./live-gauges.tsx";
import { TopConsumers } from "./top-consumers.tsx";

/** What is using the Mac right now, and the last day at a glance. */
export function OverviewPage() {
  const now = useNow(60_000);
  const range = useMemo(() => resolveRange({ preset: "24h" }, now), [now]);
  return (
    <Page title="Overview">
      <div className="flex flex-col gap-4">
        <LiveGauges />
        <TopConsumers />
        <DaySummary range={range} />
      </div>
    </Page>
  );
}
