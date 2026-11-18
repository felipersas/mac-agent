import { z } from "zod";
import { formatLocal } from "../../domain/time-range.ts";
import { UNITS } from "../summarize.ts";
import { defineTool, fail } from "../tool.ts";

export const diskUsageTool = defineTool({
  name: "disk_usage",
  description:
    "Size of the largest folders under the home directory from the latest daily snapshot, with " +
    "the change since the previous snapshot. Folders marked noAccess could not be measured.",
  input: z.object({ limit: z.number().int().min(1).max(20).default(10) }),
  run(input, context) {
    const timeZone = context.clock.timeZone();
    const usage = context.metrics.diskUsage();
    if (usage.ts === null) {
      return fail(
        "no_data",
        "No disk usage snapshot has been taken yet; the first one runs within a day.",
      );
    }
    return {
      ok: true,
      data: {
        snapshotAt: formatLocal(usage.ts, timeZone),
        previousSnapshotAt:
          usage.previousTs === null ? null : formatLocal(usage.previousTs, timeZone),
        unit: "GB",
        folders: usage.entries.slice(0, input.limit).map((entry) =>
          entry.bytes === null
            ? { path: entry.path, noAccess: true }
            : {
                path: entry.path,
                size: UNITS.gb.scale(entry.bytes),
                change:
                  entry.previousBytes === null
                    ? null
                    : UNITS.gb.scale(entry.bytes - entry.previousBytes),
              },
        ),
      },
    };
  },
});
