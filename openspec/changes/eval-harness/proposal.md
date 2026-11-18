# Proposal

## Why

Without measurement, every later improvement to the agent is a guess, and the portfolio has
no evidence. Building the harness right after the first agent gives a baseline score for
the simple chat agent, so the multi-step investigation graph that follows has to prove it
is better, in numbers.

## What Changes

- Add a scenario format: a synthetic machine history with an injected, known cause, a
  question, and the expected findings.
- Add a fixture generator that produces realistic metric histories (daily rhythm, noise,
  sleep) and injects faults: CPU hog, memory leak, memory pressure, disk growth, energy
  drain, new login item, helper-process swarm, and a red herring.
- Add a runner that executes any agent graph against scenarios through the fake ports.
- Add graders: deterministic checks (culprit, time window, evidence) and a rubric-based
  model grader for explanation quality.
- Add record/replay of model responses so evals are reproducible and free to re-run, with
  an explicit live mode.
- Add reports: per-scenario and aggregate results, cost, latency, comparison between runs,
  written as JSON and Markdown.
- Add a live mode that runs real stress processes on the developer's machine.
- Record the baseline for the `agent-chat` graph.

User-visible outcome (developer-facing): `pnpm eval` prints a scorecard; the repository
gains a results table that later changes must update.

Out of scope: safety evaluation of write actions (added with `approved-actions`), learning
curve evaluation (added with `baseline-memory`), CI gating on live model calls.

This change adds no write actions. Live mode starts and stops its own stress processes only.

## Capabilities

### New Capabilities
- `evaluation-harness`: defining scenarios, running agents against them reproducibly,
  grading and reporting results.

### Modified Capabilities

None.

## Impact

- `packages/evals`: scenarios, generator, runner, graders, reporters, CLI.
- `packages/agent`: none beyond using its fakes and graph factories; a model wrapper for
  record/replay is added as an adapter.
- CI: replay-mode evals run on every PR; live mode is manual.
- Cost: live runs consume tokens; recordings are committed so normal runs cost nothing.
