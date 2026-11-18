# Design

## Context

Builds on `agent-chat` (ports, tools, run API, events, redaction) and `eval-harness`
(baseline to beat). This change is large; it is split into four task tracks that can be
merged as separate PRs in this order: detectors → logs → investigation graph → reports.

## Goals / Non-Goals

**Goals:**
- Deterministic code finds candidates; the model only interprets and connects them.
- Use `Send` fan-out, subgraphs and reducers idiomatically, visible in the trace.
- Report numbers correct by construction.

**Non-Goals:**
- Statistical baselines per user (fixed thresholds here; `baseline-memory` replaces them).
- Continuous log ingestion. Executing recommendations.

## Decisions

**D1. Detectors (sidecar, no model).** A scheduler tick every 60s runs pure functions over
1-minute rollups through `MetricsPort`: `sustainedCpu` (app > 80% of a core for 10 min),
`memoryGrowth` (positive slope by linear fit over 30 min, > 20 MB/min, no drop),
`memoryPressure` (pressure high + swap growing 5 min), `diskDrop` (> 5 GB/h), `energyDrain`
(on battery, drain rate > 2x trailing median), `thermalThrottle` (serious for 5 min),
`newHeavyApp`, `newLoginItem`. Thresholds live in one config object. Anomalies persist in
`agent.db` (`anomaly` table) with open/update/close/reopen (15 min window) logic keyed by
`(kind, subject)`. Alternative: detectors in Rust. Rejected: keeps Rust thin and lets evals
exercise detectors through the fakes.

**D2. Notifications and tray.** The sidecar emits `{type:"notify", ...}` and
`{type:"badge", anomalies}` on the control channel; Rust shows the system notification
(Tauri notification plugin) and updates the tray. The webview may be hidden, so it is not
involved.

**D3. Logs.** New `LogPort` with `readWindow(from, to, opts)` and `listCrashReports(since)`.
Real adapter: `log show --style ndjson --start --end` with a predicate excluding debug/info
of noisy subsystems, a hard cap (200k entries) and a 20s timeout; crash and hang reports
from `~/Library/Logs/DiagnosticReports` and `/Library/Logs/DiagnosticReports` (`.ips`).
Template miner: a small Drain-style implementation in TypeScript (fixed-depth tree,
masking of numbers, hex, UUIDs, paths, IPs before clustering). Baseline tables in
`agent.db`: `log_pattern(id, template, process, first_seen, last_seen)`,
`log_pattern_stat(pattern_id, day, count)`. A daily job samples three 10-minute windows to
keep the baseline warm. Flags: `new` (first_seen within window), `surge` (rate > 5x median
of prior days and > 20 occurrences), `stopped` (daily pattern absent for 24h).

**D4. Investigation graph.**
```
triage ──(Send per aspect)──► investigator[aspect] ──► synthesize ──► (followup? ─► triage) ──► recommend ──► finalize
```
- State: `focus`, `plan`, `findings` (reducer: append, dedupe by key), `aspectStatus`
  (reducer: merge), `round`, `conclusion`, `recommendations`, `budget`.
- `triage` (reasoning model, structured output): focus + list of aspects, each with a brief.
- `investigator` is one subgraph (a bounded tool loop like the chat graph) parameterized by
  aspect: prompt, tool subset, budget (fast model). It ends with structured `Finding[]`;
  findings citing no evidence id are dropped in code. Failures are caught and recorded in
  `aspectStatus`, never thrown.
- `synthesize` (reasoning model, structured output): cause, confidence, evidence chain,
  alternatives ruled out, unknowns, `needsFollowup` with a targeted brief.
- At most 2 rounds. `recommend` produces advice items `{title, why, expectedEffect, risk,
  actionIntent?}`; `actionIntent` is carried but inert until `approved-actions`.
- New tools: `list_anomalies`, `unusual_log_patterns`, `crash_reports`, `correlate_window`.
- Events gain `branch` (aspect id) so the trace panel renders parallel lanes.

**D5. Routing from chat.** The chat graph gets a `route` node: a fast-model classifier
(structured output: `answer_directly | investigate`). `investigate` invokes the
investigation graph as a subgraph and the chat `finalize` renders its conclusion.

**D6. Reports.** Pipeline, not an agent loop:
1. `collectFacts` (code): computes a typed fact table for the range and the previous
   period, each fact `{id, label, value, unit, delta}`; includes closed anomalies and saved
   investigations.
2. `planCharts` (code + optional model pick): fixed chart set plus up to 3 model-chosen
   specs from the allowed spec schema.
3. `writeNarrative` (reasoning model): may only express figures as `{{fact:id}}`
   placeholders.
4. `validate` (code): reject any digit sequence outside placeholders (dates and ordinal
   words are whitelisted); one regeneration, then strip offending sentences.
5. `render`: substitute facts with formatted values; store `report` (facts, chart specs,
   narrative, usage) in `agent.db`.
Alternative: validate numbers after free writing. Rejected: placeholders make correctness
structural and the validator trivial.

**D7. Scheduling.** A persisted schedule table (`job, next_run_at`) checked on the 60s tick
and at startup, so missed runs catch up. Weekly report default: Monday 09:00 local.

**D8. Export.** HTML: self-contained document with charts as inline SVG rendered by ECharts
server-side rendering in the webview. PDF: Tauri webview print-to-PDF of the same document.
Masking reuses the redactor with fixed placeholders.

**D9. UI.** `features/reports` (library, viewer, export, schedule settings),
`features/anomalies` (list, detail, mute, dismiss, investigate), History markers via
`markArea`, investigation view reusing chat message rendering plus a findings table and
parallel-lane trace.

## Data flow

Rollups → detectors → `anomaly` → control channel → notification/tray. Investigation:
trigger → triage → N investigators (ports → redactor → fast model) → synthesize → events →
UI. Reports: facts (code) → narrative with placeholders (model) → validator → stored report
→ viewer/export.

## Risks / Trade-offs

- [`log show` is slow and CPU-heavy] → bounded windows, timeout, low priority, never on the
  60s tick; degrade to metrics-only.
- [Fixed thresholds cause false positives on dev machines] → conservative defaults, mute per
  kind, and replacement by learned baselines in `baseline-memory`.
- [Parallel investigators multiply cost] → per-aspect budgets on the fast model; triage
  must justify each aspect; cost is an eval metric compared with the chat baseline.
- [Graph may not beat the baseline] → publish the comparison either way.

Privacy: unusual log patterns with up to 3 redacted examples each leave the machine with a
hosted provider. Cost: target under 10 model calls per investigation and 2 per report.

## Open Questions

- Exact noisy-subsystem exclusion list for the log predicate; tuned from real output during implementation.
