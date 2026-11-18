# Evals

The eval harness measures the chat agent on synthetic Mac histories with a known cause. How it works, the commands and the limits of the synthetic data are in [`packages/evals/README.md`](../packages/evals/README.md).

**Status: no baseline is recorded yet.** `packages/evals/recordings/` is empty, so `pnpm eval` stops with a message until someone records one with an Anthropic key. Nothing runs in CI yet. Recording the baseline, CI gating, the model grader and live stress mode are still open in `openspec/changes/eval-harness/tasks.md`.
