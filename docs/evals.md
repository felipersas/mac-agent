# Evals

The eval harness measures the chat agent on synthetic Mac histories with a known cause. How it works, the commands and the limits of the synthetic data are in [`packages/evals/README.md`](../packages/evals/README.md).

**Status: no baseline is recorded yet.** `packages/evals/recordings/` is empty, so `pnpm eval` stops with a message until someone records one with an Anthropic key. Nothing runs in CI yet. Recording the baseline, CI gating, the model grader and live stress mode are still open in `openspec/changes/eval-harness/tasks.md`.

## Anomaly detectors over the suite

The detectors (`packages/agent/src/domain/anomalies/detectors.ts`) need no model, so they
are checked directly: `packages/evals/test/detectors.test.ts` runs them every five minutes
over the whole history of each scenario.

| Measure   | Result | Notes                                                     |
| --------- | ------ | --------------------------------------------------------- |
| Recall    | 8 / 8  | Every injected fault raises the expected kind of anomaly. |
| Precision | 9 / 12 | Three detections were not injected faults (below).        |
| Healthy   | 0      | `healthy-quiet` raises nothing.                           |

The three unexpected detections are the known cost of fixed thresholds:

- `sustainedCpu` for Docker Desktop in two scenarios where it is the heavy-but-expected
  distractor. It does hold more than a core all day; only a learned baseline can know that
  is normal for this machine. `baseline-memory` replaces the fixed threshold.
- `memoryGrowth` for the browser in `helper-swarm`: its memory rises with the morning
  usage curve fast enough to look like a leak for a while.
