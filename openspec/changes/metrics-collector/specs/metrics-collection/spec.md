# Spec Delta

## Purpose

Defines which resource-usage signals the app records about the Mac, how often, and the
limits on the collector's own footprint, so that history is trustworthy and cheap to keep.

## ADDED Requirements

### Requirement: System sampling
While the app is running and collection is not paused, the app SHALL record a system sample
every 5 seconds containing CPU usage, memory used, memory pressure level, swap used, load
average, free disk space on the boot volume, battery level, power source and thermal state.

#### Scenario: Steady collection
- **WHEN** the app has been running for 10 minutes without sleeping
- **THEN** between 115 and 125 system samples exist for that period

### Requirement: Process sampling
At each sample the app SHALL record per-process CPU, memory and energy impact for every
process above a significance threshold, and SHALL record the remainder as a single
aggregated "other" entry.

#### Scenario: Heavy process is captured
- **WHEN** a process uses more than 5% CPU or more than 200 MB of memory at sample time
- **THEN** that process appears individually in the sample with its name and executable path

#### Scenario: Idle processes are aggregated
- **WHEN** hundreds of idle processes are running
- **THEN** they are stored as one aggregated entry rather than one row each

### Requirement: Stable process identity
The app SHALL identify a process across samples by its executable identity rather than by
process ID, and SHALL attribute helper processes to their parent application when the
relationship is known.

#### Scenario: Process restarts
- **WHEN** an application quits and is reopened with a new process ID
- **THEN** its history appears as one continuous series

#### Scenario: Browser helpers
- **WHEN** a browser runs many helper processes
- **THEN** usage can be viewed both per helper and summed for the application

### Requirement: Periodic snapshots
The app SHALL record a snapshot of login items and launch agents at launch and every hour,
and a snapshot of disk usage for the user's top-level folders once a day.

#### Scenario: New login item appears
- **WHEN** an application registers a new launch agent
- **THEN** the next hourly snapshot includes it and it can be distinguished as new

### Requirement: Sleep awareness
The app SHALL record sleep and wake events and MUST NOT represent time spent asleep as
samples or as zero usage.

#### Scenario: Laptop sleeps overnight
- **WHEN** the Mac sleeps for 8 hours and wakes
- **THEN** history shows a gap marked as sleep, not 8 hours of idle readings

### Requirement: Collector overhead budget
The collector SHALL average less than 1% of one CPU core and less than 60 MB of memory over
any 10-minute window on the reference machine.

#### Scenario: Overhead measurement
- **WHEN** the overhead benchmark runs for 10 minutes
- **THEN** the measured average CPU and memory are within the budget

### Requirement: Pause and resume
The user SHALL be able to pause and resume collection, and the paused state SHALL persist
across restarts.

#### Scenario: Paused collection
- **WHEN** the user pauses collection
- **THEN** no new samples are written until the user resumes, and the gap is marked as paused

### Requirement: Collection resilience
A failure to read one signal MUST NOT stop collection of the others, and repeated failures
SHALL be logged without growing the log unboundedly.

#### Scenario: Battery information unavailable
- **WHEN** the machine has no battery
- **THEN** samples are recorded with battery fields empty and no error is repeated per sample
