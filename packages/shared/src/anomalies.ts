import { z } from "zod";

/** Conditions the app detects on its own, without a model. */
export const anomalyKindSchema = z.enum([
  "sustainedCpu",
  "memoryGrowth",
  "memoryPressure",
  "diskDrop",
  "energyDrain",
  "thermalThrottle",
  "newHeavyApp",
  "newLoginItem",
]);
export type AnomalyKind = z.infer<typeof anomalyKindSchema>;

export const anomalySeveritySchema = z.enum(["info", "warning", "critical"]);
export type AnomalySeverity = z.infer<typeof anomalySeveritySchema>;

export const anomalySchema = z.object({
  id: z.string(),
  kind: anomalyKindSchema,
  /** What it is about: an application, a login item, or "system". */
  subject: z.string(),
  severity: anomalySeveritySchema,
  /** One sentence a person can read without context. */
  summary: z.string(),
  /** The measurements behind it, by name. */
  detail: z.record(z.string(), z.union([z.number(), z.string()])),
  startedAt: z.number(),
  lastSeenAt: z.number(),
  /** Null while the condition still holds. */
  endedAt: z.number().nullable(),
  dismissed: z.boolean(),
});
export type Anomaly = z.infer<typeof anomalySchema>;

export const mutedKindsSchema = z.object({ kinds: z.array(anomalyKindSchema) });
export type MutedKinds = z.infer<typeof mutedKindsSchema>;

export const ANOMALY_LABELS: Record<AnomalyKind, string> = {
  sustainedCpu: "Sustained CPU",
  memoryGrowth: "Growing memory",
  memoryPressure: "Memory pressure",
  diskDrop: "Disk space dropping",
  energyDrain: "Battery draining fast",
  thermalThrottle: "Running hot",
  newHeavyApp: "New heavy application",
  newLoginItem: "New login item",
};
