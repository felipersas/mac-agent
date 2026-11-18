# Design

## Context

Depends on `agent-chat`: ports, fakes, the fake-history builder, the chat graph factory and
the usage accounting. The harness treats a graph as a black box `(question, ports, model) →
{answer, evidence, events, usage}` so later graphs plug in unchanged.

## Goals / Non-Goals

**Goals:**
- Cheap, deterministic runs in CI; honest live numbers on demand.
- Ground truth that comes from construction, not from human labelling.

**Non-Goals:**
- A general-purpose eval framework. LangSmith is optional for viewing traces, not required.
- Statistical rigor beyond repeated trials with mean and spread.

## Decisions

**D1. Scenario format.** YAML validated by zod:
```yaml
id: memory-leak-chat-helper
seed: 42
history: { days: 3, profile: developer-laptop }
faults:
  - type: memory_leak
    app: "Acme Chat"
    start: "day3 14:00"
    duration: 3h
    rate_mb_per_min: 25
distractors:
  - type: heavy_but_expected
    app: "Docker Desktop"
question: "Why did my Mac get slow this afternoon?"
expect:
  culprit: ["Acme Chat"]
  window: { start: "day3 14:00", end: "day3 17:00", min_overlap: 0.5 }
  must_mention: [memory]
  must_not_blame: ["Docker Desktop"]
```
Alternative: hand-written fixture databases. Rejected: no ground truth by construction and
painful to maintain.

**D2. History generator.** Composable layers over a seeded PRNG: base profile (apps with
diurnal usage curves and noise) → sleep schedule → fault injectors → distractors. Output
goes to the in-memory `MetricsPort` fake, and can also be written as a real `metrics.db`
for manual inspection in the app.

**D3. Runner.** For each scenario and trial: build fakes, set `ClockPort` to the scenario
"now", build the graph with the model adapter under test, run, collect events. Concurrency
limited to 4. A `GraphUnderTest` interface lets `chat` and later `investigation` register.

**D4. Graders.** Deterministic: culprit match on the structured `finalize` output when
available, otherwise alias matching over the answer; window overlap (intersection over
true window); `must_mention`, `must_not_blame`; evidence validity (cited ids exist); uncited
number rate. Model grader: fixed rubric (correct causal chain, calibrated confidence,
actionable, no fabricated figures), strongest configured model, temperature 0, structured
output. Grader responses are recorded too.

**D5. Record/replay.** A `RecordingModel` adapter wraps `ModelPort`. Key: hash of
(model id, normalized messages, tools schema). Recordings stored as JSONL under
`packages/evals/recordings/<suite>/<graph-version>/`. Modes: `replay` (default, fails on
miss), `record` (live, overwrite), `live` (no recording). Any prompt or tool-schema change
invalidates keys by design, forcing a deliberate re-record.

**D6. Metrics and report.** Aggregate: culprit accuracy, window accuracy, false-blame rate,
healthy-scenario specificity, uncited-number rate, rubric mean, mean cost, mean tool calls,
p50/p95 duration. Output: `results/<timestamp>.json` and `results/latest.md`; `pnpm eval
compare a b` prints deltas with a regression marker when accuracy drops beyond a threshold.

**D7. Suite.** 24 scenarios to start: 2 per fault type at two difficulty levels
(obvious, with distractor) plus 4 healthy and 4 ambiguous-question variants.

**D8. Live stress mode.** Scripts start bounded load (busy loop, growing allocation,
temp-file writer in a harness-owned temp dir) with hard time limits, tracked PIDs, and
cleanup in `finally` and on signals. The real collector records it; the scenario is then
evaluated against the real `metrics.db` through the real adapter. Manual only.

**D9. CI.** Replay mode runs on every PR and fails on any deterministic-metric regression
versus `results/baseline.json`. Updating the baseline is an explicit commit.

## Risks / Trade-offs

- [Synthetic data is easier than reality] → live stress mode and the manual reference
  questions from `agent-chat` complement it; state this limitation in the README.
- [Model grader noise] → it never gates CI; only deterministic metrics gate.
- [Recordings churn on every prompt edit] → expected; re-recording cost is reported so the
  price of a prompt change is visible.
- [Alias matching mis-grades paraphrases] → prefer the structured culprit field; keep an
  alias list per synthetic app.

Privacy: synthetic data only is sent to models. Cost: one full live pass of 24 scenarios ×
5 trials is the main expense; the report prints the total.

## Open Questions

- Regression threshold values; start at any drop in culprit accuracy and tune after noise is observed.
