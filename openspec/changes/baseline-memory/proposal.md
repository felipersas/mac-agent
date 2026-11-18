# Proposal

## Why

Fixed thresholds treat every Mac the same: a developer's Docker using 6 GB is flagged
forever, while a subtle change on a quiet machine goes unnoticed. The agent should learn
what is normal for this user and remember what the user told it, so that alerts become
rarer and more accurate over time. This is also where LangGraph's long-term memory is
practiced, and it produces the project's most distinctive eval: a learning curve.

## What Changes

- Compute per-application and system baselines from recorded history, by hour of week, and
  use deviation from baseline (not fixed thresholds) to flag anomalies once enough history
  exists.
- Add user feedback that the agent remembers: "this is expected", "this was useful", "this
  was wrong", plus free-form preferences stated in chat.
- Use remembered feedback in detection, investigations and reports.
- Add a Memory view where the user sees, edits and deletes everything remembered.
- Add export and wipe of all memory.
- Add the learning-curve evaluation: detection precision as feedback accumulates.

User-visible outcome: after a couple of weeks and a few corrections, the app stops
notifying about things the user considers normal and explains findings relative to "your
usual".

Out of scope: sharing memory across machines, learning from other users, model
fine-tuning, changing protections (memory can never weaken them).

Safety note: no write actions are added. Memory is new input to the model and to
detection; it is treated as untrusted with respect to safety rules and cannot approve
actions or lift protections (verified by the existing safety suite's poisoned-memory cases,
which this change extends).

## Capabilities

### New Capabilities
- `usage-baselines`: learning normal usage patterns and judging deviations against them.
- `agent-memory`: what the agent remembers from the user, how it is used, and the user's control over it.

### Modified Capabilities

None in the archived specs at the time of writing. If `investigation-reports` is archived
first, `anomaly-detection` gains a MODIFIED requirement for "Detected conditions"
(thresholds become baseline-relative); update this proposal then.

## Impact

- `packages/agent`: baseline job and tables, deviation scoring in detectors, `MemoryPort`
  real adapter (LangGraph Store over SQLite), memory tools, prompt context.
- `apps/desktop`: feedback controls on anomalies, findings and reports; Memory view.
- `packages/evals`: learning-curve suite; added poisoned-memory safety cases.
- Storage: small; baselines are aggregates.
- Privacy: remembered preferences are included (redacted) in model context when relevant.
