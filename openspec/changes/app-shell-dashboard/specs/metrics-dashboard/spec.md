# Spec Delta

## Purpose

Defines the Overview and History views that let the user see what is consuming the Mac
right now and how consumption evolved over time.

## ADDED Requirements

### Requirement: Live overview
Overview SHALL show current CPU, memory, memory pressure, disk free space, battery and
thermal state, refreshed at least every 5 seconds while visible.

#### Scenario: Values update
- **WHEN** Overview is visible for 15 seconds
- **THEN** the displayed values have refreshed at least twice

#### Scenario: Window hidden
- **WHEN** the main window is closed or hidden
- **THEN** Overview stops polling until it is visible again

### Requirement: Current top consumers
Overview SHALL list the applications consuming the most CPU, memory and energy right now,
with the option to expand an application into its individual processes.

#### Scenario: Expanding an application
- **WHEN** the user expands a browser entry
- **THEN** its helper processes are listed with their individual usage

### Requirement: Last 24 hours summary
Overview SHALL show a compact chart of system CPU and memory for the last 24 hours with
sleep periods visibly marked.

#### Scenario: Overnight sleep
- **WHEN** the Mac slept for part of the last 24 hours
- **THEN** that period is shown as a marked gap, not as zero usage

### Requirement: History range selection
History SHALL let the user choose preset ranges (1 hour, 24 hours, 7 days, 30 days) and a
custom range, and SHALL let the user zoom by dragging over any chart.

#### Scenario: Drag to zoom
- **WHEN** the user drags across a 20-minute span on a 24-hour chart
- **THEN** all History charts update to that 20-minute range

### Requirement: Synchronized charts
All charts in History SHALL share the same time axis and a synchronized hover cursor.

#### Scenario: Hover correlation
- **WHEN** the user hovers a CPU spike
- **THEN** the same instant is highlighted on the memory, energy and thermal charts

### Requirement: Peaks are visible at any range
When a chart shows summarized data, it SHALL display both average and maximum so that short
spikes remain visible.

#### Scenario: Thirty-day view
- **WHEN** the user views 30 days containing a 10-second spike
- **THEN** the spike is visible in the maximum band

### Requirement: Per-application drill-down
History SHALL show which applications contributed to a selected metric over the selected
range, and SHALL let the user isolate one application's series.

#### Scenario: Who used the CPU
- **WHEN** the user selects a range with high CPU
- **THEN** a ranked breakdown by application for that exact range is shown

### Requirement: Login items and disk views
History SHALL list login items and launch agents with the date each was first seen, and
SHALL show disk usage by folder with change since the previous snapshot.

#### Scenario: Recently added login item
- **WHEN** a login item was first seen within the last 7 days
- **THEN** it is marked as new

#### Scenario: Folder without access
- **WHEN** a folder could not be measured for lack of permission
- **THEN** it is shown as "no access" rather than as zero bytes

### Requirement: Empty and loading states
Every dashboard view SHALL present an explicit state when there is no data yet, when data
is loading, and when a query fails.

#### Scenario: First launch
- **WHEN** the app has just been installed and has no history
- **THEN** History explains that data is being collected and when charts will appear

### Requirement: Readable numbers
All metric values SHALL use human-readable units and aligned numerals, and times SHALL be
shown in the user's local time zone.

#### Scenario: Memory value
- **WHEN** a process uses 1,610,612,736 bytes
- **THEN** it is displayed as approximately 1.5 GB
