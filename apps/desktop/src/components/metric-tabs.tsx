import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs.tsx";
import type { TopMetric } from "@/lib/ipc.ts";
import { TOP_METRICS } from "@/lib/metrics.ts";

/** CPU / Memory / Energy switch; the caller renders the matching panel. */
export function MetricTabs(props: { value: TopMetric; onChange: (metric: TopMetric) => void }) {
  return (
    <Tabs value={props.value} onValueChange={(value) => props.onChange(value as TopMetric)}>
      <TabsList variant="line" className="group-data-[orientation=horizontal]/tabs:h-6">
        {TOP_METRICS.map((metric) => (
          <TabsTrigger key={metric.id} value={metric.id} className="px-2 text-xs">
            {metric.label}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
