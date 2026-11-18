/**
 * The read-only inspection tools, one per file under `inspection/`. Each
 * declares its input with zod, describes itself to the model and returns a
 * structured result or a structured error.
 */

import { batteryThermalTool } from "./inspection/battery-thermal.ts";
import { compareWindowsTool } from "./inspection/compare-windows.ts";
import { diskUsageTool } from "./inspection/disk-usage.ts";
import { findApplicationTool } from "./inspection/find-application.ts";
import { listAnomaliesTool } from "./inspection/list-anomalies.ts";
import { liveStateTool } from "./inspection/live-state.ts";
import { loginItemsTool } from "./inspection/login-items.ts";
import { makeChartTool } from "./inspection/make-chart.ts";
import { processHistoryTool } from "./inspection/process-history.ts";
import { resolveTimeRangeTool } from "./inspection/resolve-time-range.ts";
import { systemHistoryTool } from "./inspection/system-history.ts";
import { topConsumersTool } from "./inspection/top-consumers.ts";
import type { AgentTool } from "./tool.ts";

/** Every inspection tool the agent can call. None of them can change anything. */
export const INSPECTION_TOOLS: readonly AgentTool[] = [
  resolveTimeRangeTool,
  findApplicationTool,
  topConsumersTool,
  liveStateTool,
  processHistoryTool,
  systemHistoryTool,
  compareWindowsTool,
  loginItemsTool,
  diskUsageTool,
  batteryThermalTool,
  makeChartTool,
  listAnomaliesTool,
] as AgentTool[];
