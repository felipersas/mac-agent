# Spec Delta

## Purpose

Defines how recorded metrics are kept, summarized, expired and queried, so that long
history stays small and every reader gets consistent answers quickly.

## ADDED Requirements

### Requirement: Local-only storage
All metrics SHALL be stored in a single database file inside the app's data directory and
MUST NOT be transmitted off the machine by this capability.

#### Scenario: Offline use
- **WHEN** the machine has no network connection
- **THEN** collection and queries work normally

### Requirement: Rollups
The app SHALL maintain 1-minute and 1-hour summaries of system and per-process samples,
each holding at least the average and the maximum of every metric.

#### Scenario: Short spike survives rollup
- **WHEN** a process spikes to 300% CPU for 10 seconds within an otherwise idle hour
- **THEN** the 1-hour summary for that process shows a maximum near 300% and a low average

### Requirement: Retention
The app SHALL delete raw samples older than 48 hours, 1-minute summaries older than 30 days
and 1-hour summaries older than 365 days, and SHALL never delete data that has not yet been
rolled up.

#### Scenario: Old raw samples expire
- **WHEN** raw samples are older than 48 hours and their summaries exist
- **THEN** the raw samples are removed and the summaries remain

#### Scenario: App was closed for a week
- **WHEN** the app starts after being closed for 7 days
- **THEN** pending rollups are computed before any raw data is expired

### Requirement: Bounded size
At steady state the database SHALL stay below 500 MB, and the app SHALL report its current
size.

#### Scenario: Size after a month
- **WHEN** the app has collected continuously for 30 days
- **THEN** the database file is smaller than 500 MB

### Requirement: Time-series queries
The app SHALL answer a time-series query for any metric and time range by automatically
choosing the resolution, and SHALL return at most 2000 points per series.

#### Scenario: One-hour range
- **WHEN** a reader requests CPU for the last hour
- **THEN** raw-resolution points are returned

#### Scenario: Thirty-day range
- **WHEN** a reader requests CPU for the last 30 days
- **THEN** summarized points are returned, with both average and maximum, in under 200 ms

### Requirement: Top-consumer queries
The app SHALL return the processes or applications that consumed the most of a given metric
over a given time range, ranked, with their share of the total.

#### Scenario: Top memory consumers yesterday
- **WHEN** a reader requests the top 10 applications by memory for yesterday
- **THEN** 10 ranked entries are returned with average, maximum and share

### Requirement: Concurrent read access
Other components of the app SHALL be able to read the database while collection is writing,
without blocking collection and without being able to modify the data.

#### Scenario: Reader during write
- **WHEN** a long query runs while samples are being written
- **THEN** no sample is dropped and the query completes

### Requirement: Schema evolution
Schema changes SHALL be applied through versioned migrations at startup, and a failed
migration MUST leave the previous data intact.

#### Scenario: Upgrade with existing history
- **WHEN** a new app version with a schema change starts on an existing database
- **THEN** the migration runs once and prior history is still queryable

### Requirement: User-initiated deletion
The user SHALL be able to delete all recorded history.

#### Scenario: Delete history
- **WHEN** the user confirms deletion of history
- **THEN** all samples, summaries and snapshots are removed and collection continues fresh
