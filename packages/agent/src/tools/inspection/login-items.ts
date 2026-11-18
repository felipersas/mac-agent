import { z } from "zod";
import { DAY_MS } from "../../domain/resolution.ts";
import { formatLocal } from "../../domain/time-range.ts";
import { defineTool } from "../tool.ts";

export const loginItemsTool = defineTool({
  name: "login_items",
  description:
    "Login items and launch agents (things that start automatically), with the date each was " +
    "first seen. Set newWithinDays to list only the ones that first appeared recently.",
  input: z.object({
    newWithinDays: z
      .number()
      .int()
      .min(1)
      .max(365)
      .optional()
      .describe("Only items first seen in the last N days"),
  }),
  run(input, context) {
    const timeZone = context.clock.timeZone();
    const all = context.metrics.loginItems();
    const since =
      input.newWithinDays === undefined ? null : context.clock.now() - input.newWithinDays * DAY_MS;
    const items =
      since === null ? all : all.filter((item) => item.isNew && item.firstSeen >= since);
    return {
      ok: true,
      data: {
        total: all.length,
        ...(since === null ? {} : { firstSeenSince: formatLocal(since, timeZone) }),
        items: items.map((item) => ({
          label: item.label,
          path: item.path,
          kind: item.kind,
          enabled: item.enabled,
          firstSeen: formatLocal(item.firstSeen, timeZone),
        })),
      },
    };
  },
});
