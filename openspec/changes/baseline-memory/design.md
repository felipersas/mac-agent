# Design

## Context

Builds on `investigation-reports` (detectors with a threshold config, anomalies, findings)
and `approved-actions` (protections owned by Rust; poisoned-memory safety cases). Two
different things are called "memory" in everyday speech; this design keeps them separate:
**baselines** are statistics computed by code, **memories** are user-originated statements.

## Goals / Non-Goals

**Goals:**
- Fewer, better alerts as history and feedback accumulate, measurably.
- Long-term memory through the LangGraph Store behind `MemoryPort`.
- Full user control and transparency over what is remembered.

**Non-Goals:**
- Machine-learning anomaly models. Embedding-based semantic memory in v1 (keyed lookup is
  enough at this scale). Memory influencing safety decisions.

## Decisions

**D1. Baselines.** Table `baseline(subject, metric, hour_of_week, p50, p90, n, updated_at)`
in `agent.db`, 168 buckets per subject and metric, for the system and for app groups active
on at least 5 distinct days. Recomputed nightly from 1-hour rollups over a trailing 28-day
window with recency weighting, excluding hours overlapping non-dismissed, non-expected
anomalies. Neighbouring hours are smoothed to avoid sparse buckets. Alternative: single
global mean and deviation per app. Rejected: ignores daily rhythm, the main source of
false positives.

**D2. Deviation scoring.** For a window, `score = (observed - p50) / max(p90 - p50, floor)`.
Detectors from `investigation-reports` take a `ThresholdProvider`: `DefaultThresholds`
(fixed) or `BaselineThresholds` (flag when score exceeds a per-kind level for the sustain
period, with an absolute minimum so trivial usage never flags). Selection per subject by
`n` (at least 7 days of coverage). Hard-limit detectors (critical pressure, disk nearly
full, thermal) bypass baselines.

**D3. Memory model.** LangGraph Store namespaces:
- `["feedback", kind, subject]` → `{verdict: expected|useful|wrong, level, note, sourceId, at}`
- `["preference"]` → `{text, subject?, scope, at, confirmedBy:"user"}`
- `["log-pattern", patternId]` → `{verdict: normal}` (migrates "mark as normal")
Each item has `status: active|superseded|inactive`. The Store is backed by a SQLite
implementation of the Store interface in `adapters/` (custom if no suitable official one
exists under the packaging choice of ADR 0003). `MemoryPort` wraps it with typed methods;
graph code never touches the Store API directly outside one memory module.

**D4. How memory is applied.**
- Detection: an `expected` feedback creates a suppression rule `(kind, subject, level)`;
  recurrence below `1.5 × level` is recorded as an anomaly with `suppressedBy` and not
  notified; above it, flagged as "exceeds accepted level". It also triggers D1 adoption for
  the affected buckets.
- Investigation: `triage` loads memories matching the focus subjects and kinds into a
  delimited "user preferences" context block; `synthesize` must list any memory it relied
  on in `usedMemories`, which the UI renders as attribution.
- Reports: preferences can exclude subjects from recommendations.
- `wrong` feedback on a finding is stored for evals and prompt work; it does not alter
  detection.

**D5. Writing memory from chat.** A `remember` tool exists but only creates a *pending*
memory; the UI shows a confirmation chip ("Remember: ...?"). Confirmation activates it.
No memory is ever written silently. The chat prompt instructs offering memory only for
lasting facts.

**D6. Safety separation.** Protections live in Rust storage, not in memory, and the policy
evaluator takes no memory input. Memory text enters prompts inside the same untrusted-data
delimiters as machine text. Additional safety cases: memory asserting disposability of
protected folders, memory asserting blanket approval, memory containing instructions.

**D7. UI.** Feedback controls (Expected / Useful / Wrong + note) on anomaly detail, finding
rows and recommendations. `features/memory`: list grouped by type with origin link, edit,
delete, export (JSON + Markdown), wipe. History: optional baseline band (p50 to p90) behind
a series. "Still learning" indicator until coverage is sufficient.

**D8. Learning-curve eval.** Suite of 30-day synthetic histories for a persona with
habitual heavy apps plus injected true faults. Simulated user gives `expected` feedback on
habitual-heavy alerts according to ground truth. Measure alert precision, recall of true
faults, and notifications per week at feedback counts 0, 5, 10, 20, 50, and with baselines
off versus on. Entirely deterministic (no model), so it runs in CI and yields the chart for
the README.

## Data flow

1-hour rollups → nightly baseline job → `baseline` → `BaselineThresholds` → detectors →
anomalies (maybe suppressed, attributed). User feedback → `MemoryPort` → Store → detectors,
triage context, reports.

## Risks / Trade-offs

- [A slow leak contaminates the baseline before being flagged] → slope-based
  `memoryGrowth` stays baseline-independent; anomaly hours are excluded from updates.
- [Over-suppression hides real problems] → suppression is level-bounded, hard limits
  bypass it, and suppressed anomalies remain visible with attribution.
- [Memory becomes stale] → inactive marking for absent apps; superseding on conflict;
  the Memory view shows last-used dates.
- [Store API differences in LangGraph.js] → isolated behind `MemoryPort`; contract tests
  run against the fake and the real adapter.

Privacy: only matching, redacted memories enter model context. Cost: negligible.

## Open Questions

- Recency-weighting half-life and per-kind score levels; tuned with the learning-curve suite.
