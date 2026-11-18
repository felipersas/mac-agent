# ADR 0006: deterministic code finds candidates, the model interprets them

Status: accepted (2026-11-18)

## Context

"Find what is wrong with this Mac" could be handed whole to a model with tools. That is
slow, expensive, and puts detection behind a provider: no key, no detection. It also lets
the model be the source of numbers, which it gets wrong.

## Decision

Split the work by what each side is good at.

- **Code detects and computes.** Detectors are pure functions over recorded history with
  fixed thresholds; they run every minute, with or without a model. Tools compute rankings,
  peaks and deltas. Report facts are a typed table computed for the period.
- **The model plans, interprets and writes.** Investigation triage receives the detected
  anomalies and chooses aspects; workers read tool results and state findings; synthesis
  connects them. In reports the model writes prose around `{{fact:id}}` placeholders.
- **Code checks the model's output where it can be checked.** A finding that cites no
  evidence of its own branch is dropped. A report sentence with a figure outside a
  placeholder is rejected, corrected once, then stripped. Citations of unknown evidence
  are flagged.

## Consequences

- Anomaly detection and figures-only reports work with no provider configured.
- A report cannot show a wrong number: the model never sees the values, only ids and
  whether each went up or down.
- Fixed thresholds misfire on machines whose normal is unusual (the eval suite shows it
  for an always-busy app). `baseline-memory` replaces them with learned baselines.
- The model's leeway is narrower than in a free agent loop. That is the point: its
  judgement is used for planning and explanation, not for arithmetic or detection.
