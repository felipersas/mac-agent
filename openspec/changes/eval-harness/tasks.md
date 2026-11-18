# Tasks

## 1. Scenarios and generator

- [x] 1.1 Define the scenario zod schema and loader with clear validation errors; verify tests for a valid file and for each missing required part
- [x] 1.2 Implement the seeded PRNG and base profile layer (apps with diurnal curves and noise); verify same seed yields identical output by test
- [x] 1.3 Implement the sleep schedule layer; verify generated histories contain sleep gaps and no samples inside them
- [x] 1.4 Implement fault injectors: runaway CPU, memory leak, memory pressure, disk growth; verify each produces the declared signal within the declared window by test
- [x] 1.5 Implement fault injectors: energy drain, new login item, helper-process swarm; verify by test
- [x] 1.6 Implement distractors (heavy-but-expected app) and healthy profiles; verify by test
- [ ] 1.7 Add export of a generated history to a real `metrics.db`; verify the app can open it and show charts

## 2. Runner

- [x] 2.1 Define the `GraphUnderTest` interface and register the chat graph; verify one scenario runs end to end with the scripted model
- [x] 2.2 Implement the runner with trials, bounded concurrency and per-run event capture; verify a test with two scenarios and three trials
- [x] 2.3 Assert isolation: runs use only fake ports; verify a test that fails if a real adapter is constructed during a suite

## 3. Graders

- [x] 3.1 Implement deterministic graders (culprit, window overlap, must-mention, must-not-blame, evidence validity, uncited-number rate); verify unit tests including "correct culprit, wrong time"
- [ ] 3.2 Implement the rubric model grader with structured output; verify with a scripted grader model
- [ ] 3.3 Document the rubric in `packages/evals/RUBRIC.md`; verify the grader prompt is generated from that file

## 4. Record and replay

- [x] 4.1 Implement `RecordingModel` with request hashing and JSONL storage; verify record-then-replay yields identical outputs
- [ ] 4.2 Implement modes `replay`, `record`, `live` and the stale-recording failure message; verify by tests
- [x] 4.3 Report the token cost of a `record` pass; verify the figure appears in the run summary

## 5. Reporting

- [x] 5.1 Implement aggregate metrics and JSON output; verify against a hand-computed fixture
- [x] 5.2 Implement the Markdown results table with agent version, model, date and mode; verify a snapshot test
- [x] 5.3 Implement `compare` with regression highlighting; verify with two fixture result sets
- [x] 5.4 Add the CLI (`pnpm eval`, `--suite`, `--mode`, `--trials`, `--model`, `compare`) and document it in `packages/evals/README.md`; verify the documented commands run as written

## 6. Suite and baseline

- [x] 6.1 Author the 24 scenarios from design D7; verify all load and generate (lean: 10 scenarios)
- [ ] 6.2 Record a live pass of the chat graph with the default models at 5 trials; commit recordings and `results/baseline.json`
- [ ] 6.3 Add the replay eval job to CI gating on deterministic regressions; verify a deliberately worsened prompt fails the job
- [ ] 6.4 Write `docs/evals.md` with baseline results, known limitations of synthetic data and how to re-record

## 7. Live stress mode

- [ ] 7.1 Implement stress scripts with hard time limits, PID tracking and signal-safe cleanup; verify a test that interrupts a run and asserts no child remains
- [ ] 7.2 Implement evaluation against the real `metrics.db` for a just-finished stress run; verify manually on the dev machine with one CPU and one memory scenario and record the outcome in `docs/evals.md`
