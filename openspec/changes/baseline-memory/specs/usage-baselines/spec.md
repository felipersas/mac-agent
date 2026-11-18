# Spec Delta

## Purpose

Defines how the app learns what normal resource usage looks like on this particular Mac and
uses that to decide what is genuinely unusual.

## ADDED Requirements

### Requirement: Learned baselines
The app SHALL compute, for the system and for each regularly used application, typical and
high usage levels of CPU, memory and energy for each hour of the week, from recorded
history.

#### Scenario: Weekly rhythm
- **WHEN** an application is heavily used every weekday morning and idle at night
- **THEN** its baseline is high for weekday mornings and low for nights

### Requirement: Minimum history
The app SHALL use learned baselines for an application only after sufficient history
exists, and SHALL use default thresholds until then.

#### Scenario: New install
- **WHEN** the app has less than 7 days of history
- **THEN** default thresholds are used and the app states that it is still learning

#### Scenario: Newly installed application
- **WHEN** an application first appeared 2 days ago
- **THEN** default thresholds apply to it while other applications use their baselines

### Requirement: Deviation-based detection
Once baselines exist, anomalies SHALL be flagged according to how far usage departs from
the baseline for that hour, rather than by absolute level alone.

#### Scenario: Habitually heavy application
- **WHEN** an application that normally uses several gigabytes of memory uses its usual amount
- **THEN** no anomaly is flagged

#### Scenario: Unusual for this machine
- **WHEN** a normally idle application sustains moderate CPU far above its baseline
- **THEN** an anomaly is flagged even though the absolute level is below the default threshold

### Requirement: Hard limits remain
Conditions that are harmful regardless of habit SHALL still be flagged, including critical
memory pressure, nearly full disk and sustained thermal throttling.

#### Scenario: Disk almost full
- **WHEN** free disk space falls below the critical level
- **THEN** an anomaly is flagged even if low free space has been usual

### Requirement: Baselines resist contamination
Periods identified as anomalous SHALL be excluded or down-weighted when baselines are
updated, so that a problem does not become the new normal by itself.

#### Scenario: Week-long leak
- **WHEN** an application leaked memory for several days and was flagged
- **THEN** the baseline for that application does not rise to the leaking level

### Requirement: Adaptation to lasting change
A change in usage that persists and is confirmed as expected by the user SHALL be adopted
into the baseline promptly.

#### Scenario: New workflow confirmed
- **WHEN** the user marks a new sustained usage pattern as expected
- **THEN** the baseline adopts it and the pattern is no longer flagged

### Requirement: Explanations relative to normal
Anomaly descriptions, investigation findings and reports SHALL express usage relative to
the baseline where one exists.

#### Scenario: Relative wording
- **WHEN** an anomaly is flagged for an application with a baseline
- **THEN** its description states the observed level and the usual level for that time

### Requirement: Baseline visibility
The user SHALL be able to see an application's baseline alongside its actual usage in
History.

#### Scenario: Baseline band
- **WHEN** the user enables the baseline display for an application
- **THEN** a band showing typical-to-high usage appears behind the actual series

### Requirement: Baseline reset
The user SHALL be able to reset baselines for one application or for everything.

#### Scenario: Reset one application
- **WHEN** the user resets an application's baseline
- **THEN** default thresholds apply to it until enough new history exists
