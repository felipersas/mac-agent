# Spec Delta

## Purpose

Defines how the user can see and control what the app stores about their machine and what
it sends off the machine, so that the local-first promise is verifiable rather than claimed.

## ADDED Requirements

### Requirement: Data inventory
The app SHALL show what categories of data it stores, how much space each uses, and how
long each is kept.

#### Scenario: Inventory
- **WHEN** the user opens the privacy center
- **THEN** each data category is listed with its size and retention period

### Requirement: Outbound ledger
The app SHALL keep and display a record of every transmission of machine-derived data off
the machine, including time, destination, purpose and size, with the ability to view the
content sent.

#### Scenario: After an investigation
- **WHEN** an investigation used a hosted model
- **THEN** the ledger lists each request with its destination and lets the user view what was sent

#### Scenario: Nothing sent
- **WHEN** only a local model has been used
- **THEN** the ledger shows no outbound transmissions

### Requirement: No telemetry
The app MUST NOT send usage analytics, crash reports or any other data to its developer or
to third parties, other than requests to the model provider chosen by the user and the
update check.

#### Scenario: Network audit
- **WHEN** the app runs for a day with a local model and update checks disabled
- **THEN** it makes no outbound network connections

### Requirement: Local-only mode
The user SHALL be able to turn on a mode in which the app refuses to send any
machine-derived data off the machine.

#### Scenario: Hosted provider while local-only
- **WHEN** local-only mode is on and a hosted provider is selected
- **THEN** agent runs are blocked with an explanation, and the user can switch to a local model

### Requirement: External tracing is opt-in
Sending run traces to an external observability service SHALL be off by default, and
enabling it SHALL require an explicit confirmation stating what will be sent and where.

#### Scenario: Default state
- **WHEN** the app is freshly installed
- **THEN** external tracing is off and no trace data is sent

#### Scenario: Enabling
- **WHEN** the user enables external tracing
- **THEN** a confirmation describing the data and destination is required, and the ledger records these transmissions

### Requirement: Selective deletion
The user SHALL be able to delete, independently, metric history, conversations and
investigations, reports, memory, and the outbound ledger content.

#### Scenario: Delete conversations only
- **WHEN** the user deletes conversations
- **THEN** conversations are removed and metric history remains

### Requirement: Delete everything
The user SHALL be able to remove all app data and stored credentials in one confirmed step.

#### Scenario: Full wipe
- **WHEN** the user confirms deleting everything
- **THEN** all databases, logs, memory and stored keys are removed and the app returns to first-run state

### Requirement: Scope of deletion
Deletion controls MUST only remove data created by the app.

#### Scenario: Nothing else touched
- **WHEN** a full wipe completes
- **THEN** no file outside the app's own data locations and credential entries has been changed

### Requirement: Plain-language policy
The app SHALL include a plain-language description of its data practices that matches its
actual behavior, reachable from onboarding and Settings.

#### Scenario: Policy available offline
- **WHEN** the user opens the privacy description without a network connection
- **THEN** it is displayed from within the app
