# Spec Delta

## Purpose

Defines how the app is packaged, verified by the operating system, installed, updated and
removed, so that someone outside the project can run it safely.

## ADDED Requirements

### Requirement: Installable build
Each release SHALL provide a disk image for Apple silicon and Intel Macs that installs by
dragging the app to Applications.

#### Scenario: Install
- **WHEN** a user opens the disk image and drags the app to Applications
- **THEN** the app launches from Applications

### Requirement: System verification
Release builds SHALL be signed and notarized so that the operating system opens them
without a security override.

#### Scenario: First open
- **WHEN** a user opens a downloaded release for the first time
- **THEN** the system shows the standard downloaded-app confirmation and no malware or unidentified-developer block

### Requirement: Bundled agent
The release SHALL include everything needed to run the agent, with no separate runtime
installation required from the user.

#### Scenario: Clean machine
- **WHEN** the app is installed on a Mac with no developer tools
- **THEN** the agent reaches the ready state

### Requirement: Supported systems
The app SHALL state its minimum supported macOS version and SHALL refuse to run with a
clear message on older versions.

#### Scenario: Unsupported version
- **WHEN** the app is opened on an older macOS version
- **THEN** a message states the minimum version required

### Requirement: Update check
The app SHALL be able to check for a newer release, SHALL tell the user when one exists,
and MUST NOT download or install it without the user's action. The check SHALL be
disableable.

#### Scenario: New version available
- **WHEN** a newer release exists and the check is enabled
- **THEN** the app indicates an update and links to it

#### Scenario: Check disabled
- **WHEN** the user disables update checks
- **THEN** the app makes no update requests

### Requirement: Data survives updates
Installing a newer version SHALL preserve history, conversations, reports, memory and
settings.

#### Scenario: Upgrade
- **WHEN** the user replaces the app with a newer release
- **THEN** existing data is present and usable after launch

### Requirement: Reproducible release
A release SHALL be produced by an automated process from a tagged revision, only after the
test, evaluation and safety suites pass.

#### Scenario: Failing safety suite
- **WHEN** the safety suite fails for a tagged revision
- **THEN** no release is published

### Requirement: Uninstall
The app SHALL document how to remove itself completely and SHALL offer removal of its data
and its login item before uninstalling.

#### Scenario: Complete removal
- **WHEN** the user follows the removal steps
- **THEN** no app data, credential entry or login item remains

### Requirement: Published evidence
Each release SHALL be accompanied by the diagnostic evaluation results, the safety results
and the collector overhead figures for that version.

#### Scenario: Release page
- **WHEN** a release is published
- **THEN** its notes link to the results for that exact version
