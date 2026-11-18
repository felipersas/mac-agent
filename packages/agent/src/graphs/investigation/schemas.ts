import { aspectSchema, conclusionSchema } from "@mac-agent/shared";
import * as z from "zod";
import { LIMITS } from "./aspects.ts";

/** What triage must produce. */
export const planSchema = z.object({
  focus: z.string().min(1).max(300).describe("One sentence stating what is being investigated"),
  aspects: z.array(aspectSchema).min(1).max(LIMITS.aspects),
});

/** What a worker must report. */
export const reportSchema = z.object({
  findings: z.array(
    z.object({
      claim: z.string().min(1).max(400).describe("One factual statement with its figures"),
      evidenceIds: z
        .array(z.string())
        .describe("Ids of the tool results that support it, e.g. ev_3"),
      subject: z
        .string()
        .max(120)
        .nullable()
        .describe("The application or thing it is about, or null"),
    }),
  ),
});

/** What synthesis must produce: the conclusion, plus an optional request to look further. */
export const concludeSchema = conclusionSchema.extend({
  followup: aspectSchema
    .nullable()
    .describe("One aspect to examine further before concluding, or null"),
});

export const REPORT_TOOL = {
  name: "report_findings",
  description: "Report what you found and end your examination.",
  schema: reportSchema,
};
