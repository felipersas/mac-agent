# Spec Delta

## Purpose

Defines how the agent diagnoses a problem by examining several aspects of the machine in
parallel and combining the evidence into a cause, a confidence level and recommendations.

## ADDED Requirements

### Requirement: Investigation triggers
An investigation SHALL be startable from a chat question that needs diagnosis, from an
anomaly, and automatically for high-severity anomalies when the user has enabled it.

#### Scenario: Automatic investigation disabled by default
- **WHEN** a high-severity anomaly occurs and automatic investigation has not been enabled
- **THEN** no model is called and the user is offered to investigate

### Requirement: Scoped plan
An investigation SHALL begin by stating its focus (subject, time window) and which aspects
it will examine, and SHALL examine only aspects relevant to the focus.

#### Scenario: Battery question
- **WHEN** the user asks why the battery drained quickly this morning
- **THEN** the plan includes energy and CPU aspects and omits disk usage

### Requirement: Parallel examination
The selected aspects (CPU and memory, disk, login items, battery and thermal, logs and
crashes) SHALL be examined concurrently, and each SHALL report findings with evidence or an
explicit "nothing notable".

#### Scenario: Concurrent progress
- **WHEN** an investigation examines three aspects
- **THEN** the trace shows the three in progress at the same time, each with its own steps

#### Scenario: One aspect fails
- **WHEN** one aspect's examination fails or exceeds its budget
- **THEN** the others complete and the result states which aspect is missing

### Requirement: Findings
Each finding SHALL state what was observed, when, about which subject, how strongly it
relates to the focus, and the evidence supporting it.

#### Scenario: Finding without evidence
- **WHEN** an examination produces a claim with no supporting tool result
- **THEN** the claim is excluded from the synthesis

### Requirement: Synthesis
The investigation SHALL conclude with a most likely cause, a confidence level, the chain of
evidence, alternative explanations considered, and what remains unknown.

#### Scenario: Clear cause
- **WHEN** one application's memory growth coincides with memory pressure and slowdown
- **THEN** the conclusion names that application with high confidence and cites the evidence

#### Scenario: Insufficient evidence
- **WHEN** no examined aspect shows a notable finding
- **THEN** the conclusion says no cause was found rather than naming one

#### Scenario: Coincidence is not cause
- **WHEN** a heavy application was active but its usage did not change during the problem window
- **THEN** it is listed as considered and ruled out, not as the cause

### Requirement: Follow-up round
When evidence is inconclusive and budget remains, the investigation SHALL be able to run
one additional targeted round before concluding.

#### Scenario: Second look
- **WHEN** the first round points to an application but not to why
- **THEN** a second round examines that application more closely before concluding

### Requirement: Recommendations
The conclusion SHALL include recommendations ranked by expected benefit, each stating its
expected effect and its risk, and in this capability recommendations are advice only.

#### Scenario: Advice only
- **WHEN** an investigation recommends quitting an application
- **THEN** it is presented as something the user can do and nothing is executed

### Requirement: Investigation budget
An investigation SHALL have an overall budget and a budget per aspect, and SHALL report
total cost on completion.

#### Scenario: Cost reported
- **WHEN** an investigation completes
- **THEN** its total tokens, estimated cost and duration are shown

### Requirement: Saved investigations
Completed investigations SHALL be saved and reopenable with their findings, evidence and
trace.

#### Scenario: Reopen
- **WHEN** the user opens an investigation from last week
- **THEN** its conclusion, findings and charts are shown as originally produced
