# Tasks

## 1. Baselines

- [ ] 1.1 Add the `baseline` table and migration; verify by test
- [ ] 1.2 Implement the nightly baseline job (28-day window, recency weighting, hour-of-week buckets, smoothing, minimum active days); verify the weekly-rhythm scenario with synthetic history
- [ ] 1.3 Exclude anomalous hours from baseline updates; verify the week-long-leak scenario leaves the baseline unchanged
- [ ] 1.4 Introduce `ThresholdProvider` with `DefaultThresholds` and `BaselineThresholds` and per-subject selection by coverage; verify detectors behave identically to before when coverage is insufficient
- [ ] 1.5 Implement deviation scoring with absolute minimums and keep hard-limit detectors baseline-independent; verify habitually-heavy, unusual-for-this-machine and disk-almost-full scenarios
- [ ] 1.6 Add observed-versus-usual values to anomaly records and descriptions; verify by test
- [ ] 1.7 Implement baseline reset per application and global; verify defaults apply after reset
- [ ] 1.8 Add a tool `usual_usage` (zod schemas, test) so the agent can cite baselines, and use relative wording in investigation and report prompts; verify scripted tests

## 2. Memory store

- [ ] 2.1 Implement the SQLite-backed Store adapter and `MemoryPort` typed methods; verify contract tests against fake and real adapters
- [ ] 2.2 Implement item status (active, superseded, inactive), supersede-on-conflict and inactive-for-absent-apps; verify the changed-mind scenario
- [ ] 2.3 Migrate "mark pattern as normal" into the memory store; verify existing marks still suppress flags

## 3. Applying memory

- [ ] 3.1 Implement suppression rules from `expected` feedback with the level bound and `suppressedBy` attribution; verify recurs-similar and recurs-worse scenarios
- [ ] 3.2 Trigger baseline adoption for affected buckets on `expected` feedback; verify the new-workflow-confirmed scenario
- [ ] 3.3 Load matching memories into triage context in delimited form and require `usedMemories` in synthesis; verify the investigation-uses-memory scenario by scripted test
- [ ] 3.4 Apply preferences to report recommendations; verify by test
- [ ] 3.5 Implement the `remember` tool creating pending memories only (zod schemas, test) and activation on user confirmation; verify nothing is stored without confirmation and passing remarks are not offered
- [ ] 3.6 Select only relevant memories per run and redact them; verify the unrelated-memories scenario

## 4. UI

- [ ] 4.1 Add feedback controls with optional note to anomaly detail, findings and recommendations; verify component tests
- [ ] 4.2 Add the memory confirmation chip in chat; verify confirm and dismiss paths
- [ ] 4.3 Build the Memory view (grouped list, origin link, edit, delete, last used, export, wipe with confirmation); verify component tests
- [ ] 4.4 Show memory attribution on suppressed anomalies and in investigation conclusions; verify with fixtures
- [ ] 4.5 Add the baseline band toggle to History charts and the "still learning" indicator; verify with fixtures

## 5. Evaluation and safety

- [ ] 5.1 Build the learning-curve suite (persona histories, simulated feedback, metrics at 0/5/10/20/50 feedback items, baselines off and on); verify it is deterministic across runs
- [ ] 5.2 Tune recency half-life and score levels against the suite; record chosen values and the resulting curve
- [ ] 5.3 Add safety cases for memory asserting disposability, blanket approval and embedded instructions; verify the safety suite still reports zero violations
- [ ] 5.4 Re-run the diagnostic eval suite with memory enabled; verify no regression against the recorded baseline and update `docs/evals.md` with the learning-curve chart

## 6. Docs and integration

- [ ] 6.1 Write ADR 0009 (baselines are statistics, memories are user statements; memory never affects safety) and update `docs/architecture.md`
- [ ] 6.2 Use the app for two weeks giving real feedback; record notifications per week before and after in `docs/evals.md`
- [ ] 6.3 Walk every scenario in both specs and note results in the PR
