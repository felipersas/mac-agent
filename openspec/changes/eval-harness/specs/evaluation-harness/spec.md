# Spec Delta

## Purpose

Defines how the agent's diagnostic ability is measured against scenarios with known causes,
so that changes to prompts, graphs and models are judged by reproducible numbers.

## ADDED Requirements

### Requirement: Scenarios with ground truth
A scenario SHALL declare a machine history, a question, the true cause, the time window of
the problem, and the findings a correct answer must contain.

#### Scenario: Loading a scenario
- **WHEN** a scenario file is loaded
- **THEN** it is validated and rejected with a clear message if any required part is missing

### Requirement: Synthetic histories
The harness SHALL generate realistic machine histories from a seed, and the same seed SHALL
always produce the same history.

#### Scenario: Reproducible generation
- **WHEN** a history is generated twice with the same seed and parameters
- **THEN** both histories are identical

### Requirement: Fault catalog
The harness SHALL be able to inject at least these faults: runaway CPU, memory leak, memory
pressure, disk growth, energy drain, new login item, helper-process swarm, and a
misleading-but-innocent heavy process.

#### Scenario: Red herring
- **WHEN** a scenario contains an innocent heavy process alongside the true cause
- **THEN** an answer blaming the innocent process is graded as incorrect

### Requirement: No-fault scenarios
The catalog SHALL include healthy histories for which the correct answer is that nothing is
wrong.

#### Scenario: Healthy machine
- **WHEN** the agent is asked what is wrong on a healthy history
- **THEN** an answer inventing a problem is graded as incorrect

### Requirement: Isolated execution
Scenario runs SHALL execute against simulated machine state only and MUST NOT read from or
act on the real machine.

#### Scenario: Run on any computer
- **WHEN** the suite runs in replay mode on a CI machine
- **THEN** it completes without accessing the host's processes, files or network

### Requirement: Deterministic grading
The harness SHALL grade, without a model, whether the answer identifies the true cause,
whether the reported time window overlaps the true window, and whether cited evidence
exists in the run.

#### Scenario: Correct culprit, wrong time
- **WHEN** an answer names the true cause but a non-overlapping time window
- **THEN** the culprit check passes and the time-window check fails

### Requirement: Explanation grading
The harness SHALL grade explanation quality against a fixed rubric using a model grader,
and SHALL report this score separately from deterministic checks.

#### Scenario: Grader output
- **WHEN** an answer is graded for explanation quality
- **THEN** a score per rubric item and a short justification are recorded

### Requirement: Record and replay
The harness SHALL be able to record model responses during a live run and replay them
later, producing identical results without calling any model.

#### Scenario: Replay matches recording
- **WHEN** a recorded run is replayed
- **THEN** the scores equal those of the recorded run and no model is called

#### Scenario: Recording is stale
- **WHEN** a replay requests a model call that has no matching recording
- **THEN** the run fails with a message that the recording must be refreshed

### Requirement: Repeated trials
In live mode the harness SHALL run each scenario a configurable number of times and report
the mean and spread of each metric.

#### Scenario: Five trials
- **WHEN** a scenario runs with five trials
- **THEN** the report shows the pass rate over five and the variation in cost and latency

### Requirement: Efficiency metrics
For every run the harness SHALL report model calls, tool calls, tokens, estimated cost and
duration.

#### Scenario: Efficiency in the report
- **WHEN** a suite finishes
- **THEN** each scenario row includes its cost, token and tool-call figures

### Requirement: Comparison
The harness SHALL compare two result sets and report per-metric differences, highlighting
regressions.

#### Scenario: Prompt change regression
- **WHEN** a new result set scores lower on culprit accuracy than the baseline
- **THEN** the comparison highlights the regression and the scenarios that changed

### Requirement: Published results
The harness SHALL produce a human-readable results table suitable for the README, stating
the agent version, model, date and whether results are replayed or live.

#### Scenario: Results table
- **WHEN** a suite completes
- **THEN** a Markdown table with aggregate and per-scenario results is written

### Requirement: Live stress mode
The harness SHALL offer an opt-in mode that creates real load on the current machine,
records it with the real collector, and MUST stop all load it started when it ends or is
interrupted.

#### Scenario: Interrupted live run
- **WHEN** a live stress run is interrupted
- **THEN** every process the harness started is terminated
