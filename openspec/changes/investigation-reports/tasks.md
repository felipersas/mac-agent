# Tasks

## 1. Anomaly detection

- [ ] 1.1 Add `anomaly` and `schedule` tables and the 60s scheduler tick with catch-up at startup; verify with the fake clock
- [ ] 1.2 Implement `sustainedCpu`, `memoryGrowth`, `memoryPressure` as pure functions with a shared threshold config; verify unit tests including the brief-spike negative case
- [ ] 1.3 Implement `diskDrop`, `energyDrain`, `thermalThrottle`, `newHeavyApp`, `newLoginItem`; verify unit tests per detector
- [ ] 1.4 Implement open/update/close/reopen and deduplication keyed by kind and subject; verify a two-hour condition yields one anomaly
- [ ] 1.5 Add anomaly routes and schemas in `packages/shared` (list, detail, dismiss, mute kind); verify route tests
- [ ] 1.6 Emit `notify` and `badge` on the control channel and show system notifications and tray badge from Rust with severity, per-kind mute and quiet setting; verify one notification per anomaly manually and by Rust unit test of the gating logic
- [ ] 1.7 Build the Anomalies view (list, filters, detail, dismiss, mute, Investigate) and History markers; verify component tests with fixtures
- [ ] 1.8 Run all eval scenarios through the detectors; verify every injected fault is detected and healthy histories produce none, and record precision and recall in `docs/evals.md`

## 2. Log analysis

- [ ] 2.1 Define `LogPort` and its in-memory fake with a synthetic log generator; verify contract tests
- [ ] 2.2 Implement the real adapter over `log show` with predicate, cap and timeout, and the crash-report reader; verify parser tests over captured ndjson and `.ips` fixtures
- [ ] 2.3 Implement the template miner with masking rules; verify same-message-different-values and distinct-messages tests, and a throughput test of 200k lines under 5 seconds
- [ ] 2.4 Implement pattern baseline tables and the daily sampling job; verify with the fake clock
- [ ] 2.5 Implement `new`, `surge` and `stopped` flags and "mark as normal"; verify unit tests including routine noise not flagged
- [ ] 2.6 Implement correlation of patterns and crashes with anomalies by time and application; verify by test
- [ ] 2.7 Implement tools `unusual_log_patterns` and `crash_reports` with zod schemas, example-count cap, redaction and tests, including an instruction-in-log-line fixture
- [ ] 2.8 Add log-fault injectors and six log scenarios to the eval suite (new error, surge, stopped heartbeat, crash loop, benign novelty, injection attempt); verify they load and run

## 3. Investigation graph

- [ ] 3.1 Define schemas for focus, plan, finding, conclusion and recommendation in `packages/shared`; verify schema tests
- [ ] 3.2 Implement graph state with reducers for findings and aspect status; verify reducer unit tests for append, dedupe and merge
- [ ] 3.3 Implement `triage` with structured output and prompt v1; verify scripted tests that a battery question omits the disk aspect
- [ ] 3.4 Implement the parameterized investigator subgraph with per-aspect tools, prompt and budget, dropping uncited findings; verify scripted tests per aspect
- [ ] 3.5 Implement fan-out with `Send`, failure isolation per branch and branch-tagged events; verify three branches run concurrently and one failing branch does not fail the run
- [ ] 3.6 Implement `synthesize` with structured output, the no-cause path and the ruled-out list; verify scripted tests for clear cause, insufficient evidence and coincidence
- [ ] 3.7 Implement the follow-up round limited to two rounds, `recommend` and `finalize`; verify the round cap by test
- [ ] 3.8 Implement tools `list_anomalies` and `correlate_window` with zod schemas and tests
- [ ] 3.9 Add the `route` node to the chat graph and invoke the investigation graph as a subgraph; verify direct and investigate paths by scripted tests
- [ ] 3.10 Add investigation routes, persistence and the opt-in automatic trigger for high-severity anomalies (off by default); verify no model call occurs when disabled
- [ ] 3.11 Build the investigation view: plan, parallel-lane trace, findings table, conclusion, recommendations as advice, cost; verify with recorded event fixtures
- [ ] 3.12 Register the investigation graph in the eval harness, record a live pass, and publish chat-versus-investigation results (accuracy, false blame, cost, duration) in `docs/evals.md`
- [ ] 3.13 Write ADR 0006 (deterministic candidates, model interprets) and add the graph Mermaid diagram to `docs/architecture.md`

## 4. Reports

- [ ] 4.1 Implement `collectFacts` producing the typed fact table with previous-period deltas; verify against hand-computed fixtures
- [ ] 4.2 Implement the fixed chart set and model-chosen chart specs constrained by schema; verify invalid specs are rejected
- [ ] 4.3 Implement `writeNarrative` with fact placeholders and prompt v1, and the validator with one regeneration then sentence stripping; verify a scripted narrative with a raw number is corrected
- [ ] 4.4 Implement rendering and report persistence, plus the no-model report path; verify both by test
- [ ] 4.5 Implement weekly scheduling with missed-run catch-up and schedule settings; verify with the fake clock
- [ ] 4.6 Build the Reports view (library, viewer with interactive charts, cost, delete, generate for range); verify component tests
- [ ] 4.7 Implement HTML and PDF export with the masking option; verify an exported file opens standalone and a masked export contains no user name, home path or host name
- [ ] 4.8 Add a report-faithfulness grader to the eval harness (every rendered figure equals a fact) and run it over all scenarios; verify zero violations and record it in `docs/evals.md`

## 5. Integration

- [ ] 5.1 Run for one week on the dev machine; review anomalies for false positives, tune thresholds, and record what changed
- [ ] 5.2 Walk every scenario of the four specs manually against real data and note results in the PR
