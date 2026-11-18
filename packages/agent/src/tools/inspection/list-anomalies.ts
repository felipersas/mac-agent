import { z } from "zod";
import { formatLocal } from "../../domain/time-range.ts";
import { defineTool, describeRange, fail, rangeInput, resolveRange } from "../tool.ts";

export const listAnomaliesTool = defineTool({
  name: "list_anomalies",
  description:
    "Problems the app detected on its own (sustained CPU, growing memory, memory pressure, " +
    "disk dropping, battery drain, heat, new heavy apps, new login items) that were active in a " +
    "time range, with when each started and ended. A good first call for open-ended questions.",
  input: z.object({ range: rangeInput }),
  run(input, context) {
    const resolved = resolveRange(input.range, context);
    if (!resolved.ok) {
      return resolved.outcome;
    }
    if (context.anomalies === undefined) {
      return fail("no_data", "Anomaly detection is not running, so there is no list to consult.");
    }
    const timeZone = context.clock.timeZone();
    const { fromMs, toMs } = resolved.range;
    const anomalies = context.anomalies
      .list({ since: fromMs, includeDismissed: true })
      .filter((anomaly) => anomaly.startedAt < toMs);
    return {
      ok: true,
      data: {
        range: describeRange(resolved.range),
        count: anomalies.length,
        anomalies: anomalies.map((anomaly) => ({
          kind: anomaly.kind,
          subject: anomaly.subject,
          severity: anomaly.severity,
          summary: anomaly.summary,
          started: formatLocal(anomaly.startedAt, timeZone),
          ended: anomaly.endedAt === null ? "still active" : formatLocal(anomaly.endedAt, timeZone),
        })),
      },
    };
  },
});
