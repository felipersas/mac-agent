# Spec Delta

## Purpose

Defines which conditions in recorded metrics are flagged as anomalies without any model
involvement, and how the user is made aware of them without being spammed.

## ADDED Requirements

### Requirement: Detection without a model
Anomalies SHALL be detected by deterministic rules over recorded metrics, and detection
MUST work with no language model configured.

#### Scenario: No provider configured
- **WHEN** an application uses excessive CPU for a long period and no model is configured
- **THEN** the anomaly is still detected and listed

### Requirement: Detected conditions
The app SHALL detect sustained high CPU by an application, steadily growing memory, high
memory pressure with swap growth, rapid loss of free disk space, abnormal battery drain,
sustained thermal throttling, a heavy application never seen before, and a new login item.

#### Scenario: Runaway process
- **WHEN** an application stays above the CPU threshold for longer than the sustain period
- **THEN** a "sustained CPU" anomaly is recorded with the application, start time and peak

#### Scenario: Memory leak
- **WHEN** an application's memory grows steadily for the sustain period without returning
- **THEN** a "growing memory" anomaly is recorded with its growth rate

#### Scenario: Brief spike
- **WHEN** an application spikes above the CPU threshold for a few seconds only
- **THEN** no anomaly is recorded

### Requirement: Anomaly record
Each anomaly SHALL record its kind, subject, severity, start, end or ongoing status, and the
measurements that triggered it.

#### Scenario: Ongoing anomaly ends
- **WHEN** the triggering condition stops
- **THEN** the anomaly is closed with its end time and total duration

### Requirement: Deduplication
A continuing condition SHALL produce one anomaly that is updated, not a new anomaly per
detection cycle, and a recurrence shortly after closing SHALL reopen the same anomaly.

#### Scenario: Long-running condition
- **WHEN** a condition persists for two hours
- **THEN** exactly one anomaly exists for it

### Requirement: Notifications
The app SHALL notify the user of new anomalies at or above a chosen severity, MUST NOT send
more than one notification per anomaly, and SHALL respect a per-kind mute and a global quiet
setting.

#### Scenario: Significant anomaly
- **WHEN** a high-severity anomaly is detected while notifications are enabled
- **THEN** one system notification is shown that opens the anomaly in the app

#### Scenario: Muted kind
- **WHEN** the user has muted a kind of anomaly
- **THEN** anomalies of that kind are listed but never notified

### Requirement: Anomaly list and chart markers
The app SHALL list anomalies with filtering by kind and time, and SHALL mark them on History
charts at their time span.

#### Scenario: Marker on chart
- **WHEN** the user views a range containing an anomaly
- **THEN** the anomaly's span is marked and selecting it opens its details

### Requirement: Investigate from an anomaly
From any anomaly the user SHALL be able to start an investigation scoped to it.

#### Scenario: Explain this
- **WHEN** the user chooses "Investigate" on an anomaly
- **THEN** an investigation starts with the anomaly's subject and time window as its focus

### Requirement: Dismissal
The user SHALL be able to dismiss an anomaly, and dismissed anomalies SHALL be hidden by
default but recoverable.

#### Scenario: Dismiss
- **WHEN** the user dismisses an anomaly
- **THEN** it leaves the default list and remains available under a dismissed filter
