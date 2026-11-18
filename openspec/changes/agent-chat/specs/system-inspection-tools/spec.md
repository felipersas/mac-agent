# Spec Delta

## Purpose

Defines the read-only tools through which the agent learns about the machine, and the
guarantees that make their output safe, bounded and numerically trustworthy.

## ADDED Requirements

### Requirement: Read-only guarantee
Inspection tools MUST NOT modify files, processes, settings or recorded history.

#### Scenario: Tool cannot write
- **WHEN** any inspection tool is invoked with any input
- **THEN** no file, process or setting on the machine is changed

### Requirement: Time-range resolution
Tools SHALL accept absolute time ranges and relative expressions resolved against the
user's local time, and SHALL echo the resolved range in their result.

#### Scenario: "Yesterday at 3pm"
- **WHEN** the agent requests the range for yesterday 15:00 to 16:00
- **THEN** the result states the exact local start and end it covered

### Requirement: Top consumers
A tool SHALL return the ranked applications or processes for a metric (CPU, memory, energy)
over a time range, with average, maximum and share.

#### Scenario: Top CPU in a window
- **WHEN** the agent asks for top CPU consumers in a given hour
- **THEN** it receives a ranked list with average, maximum and share for each entry

### Requirement: Process and system history
Tools SHALL return a summarized history for one application or for the whole system over a
range, including notable peaks with their timestamps.

#### Scenario: Peak identification
- **WHEN** the agent requests an application's CPU history over a day containing one spike
- **THEN** the result identifies the spike with its start time, duration and peak value

### Requirement: Window comparison
A tool SHALL compare two time ranges and report which applications and system metrics
changed the most between them.

#### Scenario: Before and after
- **WHEN** the agent compares the hour before a slowdown with the hour of the slowdown
- **THEN** it receives the applications with the largest increase, ranked

### Requirement: Snapshots
Tools SHALL return current and historical login items, disk usage by folder with change
over time, and battery and thermal history.

#### Scenario: New login items this week
- **WHEN** the agent asks which login items first appeared in the last 7 days
- **THEN** it receives exactly those items with their first-seen dates

### Requirement: Live state
A tool SHALL return the current system state and current top consumers.

#### Scenario: "What is heavy right now"
- **WHEN** the agent requests live state
- **THEN** it receives values no older than 10 seconds

### Requirement: Bounded results
Every tool result SHALL be limited in size, and SHALL say so explicitly when it was
truncated or summarized.

#### Scenario: Very long range
- **WHEN** the agent requests history for 30 days
- **THEN** it receives a summary within the size limit and a note describing the resolution

### Requirement: Numbers come from data
All figures in tool results SHALL be computed from recorded data by deterministic code, and
results SHALL distinguish "no data recorded" from zero.

#### Scenario: Range during sleep
- **WHEN** the agent requests a range in which the Mac was asleep
- **THEN** the result says no data was recorded because the machine was asleep

### Requirement: Structured errors
A tool that cannot fulfil a request SHALL return a structured error with a reason the agent
can act on, and MUST NOT crash the run.

#### Scenario: Unknown application
- **WHEN** the agent asks for the history of an application that never appears in history
- **THEN** it receives a "not found" result listing close name matches

### Requirement: Chart specification
A tool SHALL let the agent request a chart by declaring metric, subject, range and chart
type, and the chart SHALL be drawn from recorded data rather than from model-written values.

#### Scenario: Chart in an answer
- **WHEN** the agent requests a line chart of an application's memory for yesterday
- **THEN** the answer includes a chart rendered from recorded data for that range
