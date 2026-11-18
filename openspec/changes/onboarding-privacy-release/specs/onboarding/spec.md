# Spec Delta

## Purpose

Defines the first-run experience: explaining what the app does and records, requesting
optional system permissions with clear reasons, and getting the user to a working state
quickly, even if they decline everything.

## ADDED Requirements

### Requirement: First-run flow
On first launch the app SHALL present a short flow covering what it does, what it records
locally, optional permissions, model setup and launch at login, and every step SHALL be
skippable.

#### Scenario: Skip everything
- **WHEN** the user skips every optional step
- **THEN** the app opens with collection running and the dashboard usable

#### Scenario: Not shown again
- **WHEN** the user completes or skips the flow and restarts the app
- **THEN** the flow is not shown again but is reachable from Settings

### Requirement: Permission explanations
Before the system asks for a permission, the app SHALL state what the permission enables,
what the app will not do with it, and what stops working without it.

#### Scenario: Full Disk Access
- **WHEN** the flow reaches Full Disk Access
- **THEN** it explains that it enables measuring protected folders and that declining leaves those folders shown as "no access"

### Requirement: No permission is mandatory
The app SHALL remain usable with any or all optional permissions denied, with affected
features showing a clear degraded state.

#### Scenario: Notifications denied
- **WHEN** notifications are denied
- **THEN** anomalies still appear in the app and the tray, and the app states that notifications are off

#### Scenario: Automation denied
- **WHEN** automation permission is denied
- **THEN** quit actions are shown as unavailable with the reason and a link to grant it

### Requirement: Permission status
The app SHALL show the current state of each permission, re-check on demand and when the
app regains focus, and link to the relevant system settings pane.

#### Scenario: Granted outside the app
- **WHEN** the user grants a permission in System Settings and returns to the app
- **THEN** the status updates without restarting the app

### Requirement: Demo mode
The user SHALL be able to explore the app with a clearly labelled synthetic history,
without affecting or mixing with real recorded data.

#### Scenario: Enter demo mode
- **WHEN** the user enables demo mode
- **THEN** all views show synthetic data under a persistent "Demo data" label

#### Scenario: Leave demo mode
- **WHEN** the user disables demo mode
- **THEN** real data is shown again and nothing from the demo remains in real history

#### Scenario: Actions in demo mode
- **WHEN** an action is proposed while in demo mode
- **THEN** it can be previewed as a simulation only and nothing on the machine is changed

### Requirement: Launch at login
The user SHALL be able to enable or disable starting the app at login, and it SHALL be off
unless the user turns it on.

#### Scenario: Enabled
- **WHEN** the user enables launch at login and logs in again
- **THEN** the app starts in the menu bar without opening its window

### Requirement: Time to first value
A new user SHALL be able to reach a meaningful screen within two minutes of first launch.

#### Scenario: Fresh install
- **WHEN** a user completes onboarding on a fresh install
- **THEN** Overview shows live values immediately and explains when history charts will fill in

### Requirement: Diagnostics
The app SHALL provide a screen with version, component status and an export of recent logs
with personal identifiers masked.

#### Scenario: Export logs
- **WHEN** the user exports diagnostics
- **THEN** a file is produced that contains no API keys, user name or home path
