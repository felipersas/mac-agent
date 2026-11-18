# Spec Delta

## Purpose

Defines the periodic and on-demand reports that summarize how the machine was used, with
charts and with numbers the user can trust.

## ADDED Requirements

### Requirement: Weekly report
The app SHALL produce a report for each completed week covering top consumers of CPU,
memory and energy, disk change, anomalies and their explanations, login item changes, and
recommendations.

#### Scenario: Week completes
- **WHEN** a week ends and the app is running with a model configured
- **THEN** a report for that week is generated and the user is notified once

#### Scenario: App was closed at the scheduled time
- **WHEN** the app starts after a scheduled report time has passed
- **THEN** the missed report is generated for the correct week

### Requirement: On-demand report
The user SHALL be able to request a report for any time range with recorded data.

#### Scenario: Custom range
- **WHEN** the user requests a report for the last three days
- **THEN** a report covering exactly that range is produced

### Requirement: Every number is real
Every figure in a report's text SHALL be a value computed from recorded data, and a report
MUST NOT be published with a figure that cannot be traced to such a value.

#### Scenario: Unsupported figure
- **WHEN** generated report text contains a figure not present among the computed values
- **THEN** the text is corrected or regenerated before the report is shown

### Requirement: Charts from data
Charts in reports SHALL be rendered from recorded data according to a declared
specification, and SHALL remain interactive when viewed in the app.

#### Scenario: Chart matches History
- **WHEN** the user opens a report chart's range in History
- **THEN** the same values are shown

### Requirement: Comparison with the previous period
Reports SHALL state how key figures changed relative to the previous period of equal length.

#### Scenario: Week over week
- **WHEN** a weekly report is generated and the prior week has data
- **THEN** each headline figure shows its change from the prior week

### Requirement: Report without a model
When no model is configured, the app SHALL still produce a report containing the computed
figures and charts, without narrative.

#### Scenario: No provider
- **WHEN** a weekly report is due and no model is configured
- **THEN** a figures-and-charts report is produced and labelled as having no narrative

### Requirement: Export
A report SHALL be exportable as a self-contained HTML file and as PDF, with charts included
as static images in the PDF.

#### Scenario: Export PDF
- **WHEN** the user exports a report as PDF
- **THEN** the file contains the text and all charts and opens without the app

### Requirement: Privacy of exports
Exports SHALL offer an option to mask personal identifiers so the report can be shared.

#### Scenario: Shareable export
- **WHEN** the user exports with masking enabled
- **THEN** user name, home path and host name do not appear in the file

### Requirement: Report library
Reports SHALL be listed by period, reopenable, and deletable.

#### Scenario: Delete report
- **WHEN** the user deletes a report
- **THEN** it is removed from the list and from the machine

### Requirement: Schedule control
The user SHALL be able to enable or disable the weekly report and choose its day and time.

#### Scenario: Disabled
- **WHEN** the weekly report is disabled
- **THEN** no scheduled report is generated and no model is called for it

### Requirement: Report cost
Each report SHALL show the tokens and estimated cost used to produce it.

#### Scenario: Cost on report
- **WHEN** a report with narrative is opened
- **THEN** its token count and estimated cost are available
