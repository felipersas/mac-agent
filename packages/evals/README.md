# Evals

The eval harness measures the chat agent on synthetic Mac histories whose cause is known. Each scenario generates a history, injects one fault (or none) and asks a question. The expected culprit and time window come from the construction of the history, not from human labels, so grading is deterministic.

## What it measures

| Metric                                          | Meaning                                                                                                         |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Culprit accuracy                                | Faulty scenarios where an expected culprit is named in the answer.                                              |
| Window accuracy                                 | Faulty scenarios where the times in the answer overlap the true window by at least `min_overlap` (default 0.5). |
| False-blame rate                                | Runs that blame an app that is not an expected culprit.                                                         |
| Healthy specificity                             | Healthy scenarios where no app is blamed.                                                                       |
| Evidence validity                               | Runs whose citations all refer to evidence the run produced.                                                    |
| Uncited numbers                                 | Measurements stated without a citation, mean per run.                                                           |
| Model calls, tool calls, tokens, cost, duration | Mean per run; duration as p50 and p95.                                                                          |

The text rules are heuristics, and they are deliberately simple:

- An app is blamed when its name appears within 80 characters of a cause word: "caused", "causing", "culprit", "responsible", "to blame", "hogging", "driving", "the problem". Negations ("is not the cause") are not detected.
- A must-not-blame app that is only mentioned is fine when a culprit is named too. It fails when it is blamed, or when it is named and the scenario is faulty but no culprit is named.
- Times are read as local `YYYY-MM-DD HH:mm`, or as bare `HH:mm` on the last date mentioned (or the last day of the history when no date is given). The span runs from the earliest to the latest time mentioned.

## Commands

Run from the repository root. Each one runs as written:

```bash
pnpm eval                                              # replay the chat suite offline (default)
pnpm eval --suite chat --mode replay --trials 1 --model claude-haiku-5-5
ANTHROPIC_API_KEY=<key> pnpm eval --mode record --trials 5   # call the model and store its replies
ANTHROPIC_API_KEY=<key> pnpm eval --mode live --trials 1     # call the model and store nothing
pnpm eval compare results/<before>.json results/<after>.json
```

- `--suite` (default `chat`), `--mode` (`replay`, `record` or `live`; default `replay`), `--trials` (default 1), `--model` (default `claude-haiku-5-5`).
- Each run writes `results/<timestamp>.json` and `results/latest.md`, and prints the table.
- The exit code is 1 when any run failed (the error is in the JSON), and `compare` exits 1 on a regression: a drop in culprit, window or healthy-specificity accuracy, or a rise in false-blame rate.
- `replay` never calls a model. Without recordings it stops and prints how to record them.

## Recording a baseline with Haiku

1. Set `ANTHROPIC_API_KEY` and run `pnpm eval --mode record --trials 5`.
2. This overwrites `recordings/chat/replies.jsonl` with the new replies and prints the record pass totals: runs, tokens and estimated cost.
3. Commit the recordings file. From then on `pnpm eval` replays the same answers offline.

Expected cost: Haiku 5.5 is priced at $0.10 per million input tokens and $0.50 per million output tokens (`packages/agent/src/domain/pricing.ts`). A run makes about 2 to 5 model calls, and each one resends the system prompt and the tool schemas, which is roughly 4 to 8 thousand input tokens. That puts one full pass of the 10 scenarios at 5 trials somewhere around $0.05 to $0.15. This is an estimate; the record pass prints the actual figure.

Any change to a prompt, a message or a tool changes the request, so its recording no longer matches. Replay then fails with a "Recording is stale" error that names the file. Re-record to refresh it, and expect the cost of the re-record to be paid again.

## Scenarios

`scenarios/chat/*.yaml`, ten scenarios:

| Scenario                 | What it tests                                                        |
| ------------------------ | -------------------------------------------------------------------- |
| `runaway-cpu-obvious`    | A runaway process pins the CPU in one afternoon.                     |
| `runaway-cpu-distractor` | The same, with a steadily heavy app present all along.               |
| `memory-leak-obvious`    | Memory grows linearly in one app for three hours.                    |
| `memory-leak-distractor` | The same, with a heavy app as a red herring.                         |
| `energy-drain`           | One app drives the energy impact.                                    |
| `helper-swarm`           | One app spawns many helper processes.                                |
| `new-login-item`         | A login item appeared recently.                                      |
| `disk-growth`            | A folder grew by 12 GB since the last snapshot.                      |
| `healthy-quiet`          | Nothing is wrong; the answer must not blame anything.                |
| `healthy-heavy-expected` | Nothing is wrong, but a heavy app is present; it must not be blamed. |

A scenario file looks like this:

```yaml
id: memory-leak-distractor
seed: 104
history: { days: 3, profile: developer-laptop }
faults:
  - type: memory_leak
    app: Acme Chat
    start: "day3 11:00"
    duration: 3h
    rate_mb_per_min: 25
distractors:
  - type: heavy_but_expected
    app: Docker Desktop
    cpu: 120
question: "Why is my Mac using so much memory this morning?"
expect:
  culprit: ["Acme Chat"]
  window: { start: "day3 11:00", end: "day3 14:00", min_overlap: 0.5 }
  must_mention: ["memory"]
  must_not_blame: ["Docker Desktop"]
```

Times are `dayN HH:mm` in UTC from the start of the history, and the scenario's "now" is the end of the last day. The loader rejects unknown fields and bad times with the file and field named.

## Limits of synthetic data

- Generated machines are simpler than real ones: five or so apps, clean daily curves, one fault per scenario, and faults that are sharp and easy to see.
- A good score shows the agent reads clean signals correctly. It does not show that it diagnoses real machines.
- The graders are text heuristics. They can misjudge paraphrases, negations and answers that name an app without blaming it.
- Replay measures the recorded answers. Once the prompt changes, the numbers describe a model that no longer runs.
- Live stress mode (a real machine under load) and a model grader are not built yet.
