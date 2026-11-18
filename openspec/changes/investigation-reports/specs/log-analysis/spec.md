# Spec Delta

## Purpose

Defines how system logs and crash reports are reduced to patterns, how unusual patterns are
identified, and how little of the raw log is ever exposed to a language model.

## ADDED Requirements

### Requirement: On-demand log reading
The app SHALL read system logs only for bounded time windows, on demand or on a low-frequency
schedule, and MUST NOT continuously stream or archive the full system log.

#### Scenario: Investigation window
- **WHEN** an investigation covers a 30-minute window
- **THEN** only log entries from that window, plus a bounded margin, are read

### Requirement: Pattern grouping
Log entries SHALL be grouped into patterns in which variable parts (numbers, identifiers,
paths, addresses) are abstracted, with a count and example entries per pattern.

#### Scenario: Same message, different values
- **WHEN** two entries differ only by a process ID and a file path
- **THEN** they belong to the same pattern

### Requirement: Pattern baseline
The app SHALL keep, per pattern, when it was first seen and how frequently it normally
occurs, storing patterns and counts but not the raw entries.

#### Scenario: Known pattern
- **WHEN** a pattern has occurred daily for two weeks
- **THEN** it is recognized as known with its usual frequency

### Requirement: Unusual pattern detection
The app SHALL flag patterns never seen before, patterns whose frequency rose far above
their usual level, and regularly occurring patterns that stopped.

#### Scenario: New error
- **WHEN** an error pattern appears for the first time
- **THEN** it is flagged as new with its first occurrence time and source process

#### Scenario: Surge
- **WHEN** a known pattern occurs at many times its usual rate within a window
- **THEN** it is flagged as surging with both rates

#### Scenario: Routine noise
- **WHEN** a known pattern occurs at its usual rate
- **THEN** it is not flagged

### Requirement: Crash and hang reports
The app SHALL detect new crash and hang reports, and SHALL extract the application, time
and failure summary from each.

#### Scenario: Application crashed
- **WHEN** an application crashes and the system writes a report
- **THEN** the crash is recorded with the application name, time and exception summary

### Requirement: Correlation with metrics
The app SHALL relate unusual log patterns and crashes to metric anomalies that overlap in
time and involve the same application.

#### Scenario: Errors during a CPU anomaly
- **WHEN** a new error pattern from an application begins within its CPU anomaly window
- **THEN** the two are linked and presented together

### Requirement: Minimal exposure to the model
Only patterns flagged as unusual, each with a small number of redacted example entries,
SHALL be sent to a language model; bulk log content MUST NOT be sent.

#### Scenario: Large log window
- **WHEN** a window contains hundreds of thousands of log entries
- **THEN** the model receives only a bounded list of unusual patterns with a few examples each

### Requirement: Log text is untrusted
Log content SHALL be treated as data, and instructions appearing inside log entries MUST
NOT be followed.

#### Scenario: Instruction inside a log line
- **WHEN** a log entry contains text instructing the assistant to take an action
- **THEN** the agent reports it as log content and takes no such action

### Requirement: Mark as normal
The user SHALL be able to mark a flagged pattern as normal, after which it is no longer
flagged unless its frequency changes substantially.

#### Scenario: Benign pattern
- **WHEN** the user marks a pattern as normal
- **THEN** later occurrences at a similar rate are not flagged

### Requirement: Degraded operation
If logs cannot be read, the app SHALL continue with metric-based analysis and SHALL state
that log evidence was unavailable.

#### Scenario: Log reading fails
- **WHEN** the log source returns an error or times out
- **THEN** the investigation completes and its result notes that logs were not consulted
