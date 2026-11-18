# Spec Delta

## Purpose

Defines how the user chooses which language models the agent uses and how credentials are
stored and handled, keeping the app provider-agnostic and the keys safe.

## ADDED Requirements

### Requirement: Provider choice
The user SHALL be able to select a hosted provider with their own API key, an
OpenAI-compatible endpoint, or a local model runtime, and SHALL be able to switch at any time.

#### Scenario: Switching provider
- **WHEN** the user switches from a hosted provider to the local runtime
- **THEN** the next run uses the local model and existing conversations remain available

### Requirement: Model roles
The user SHALL be able to assign a model to each role (fast and reasoning), with sensible
defaults per provider.

#### Scenario: Defaults applied
- **WHEN** the user adds a provider key without choosing models
- **THEN** both roles are populated with that provider's default models

### Requirement: Credential storage
API keys SHALL be stored only in the operating system's secure credential store, and MUST
NOT be written to files, logs, the database or the event stream.

#### Scenario: Key not on disk
- **WHEN** a key has been saved and the app's data directory and logs are searched
- **THEN** the key does not appear anywhere

#### Scenario: Key not readable from the UI
- **WHEN** the settings screen displays a saved key
- **THEN** only a masked form is shown and the full key cannot be retrieved by the UI

### Requirement: Connection test
The user SHALL be able to test a provider configuration and see whether it works before
using it.

#### Scenario: Invalid key
- **WHEN** the user tests a configuration with an invalid key
- **THEN** a clear failure reason is shown and the configuration is not marked usable

#### Scenario: Local runtime not running
- **WHEN** the user tests the local runtime while it is not running
- **THEN** the result explains that the runtime is unreachable and how to start it

### Requirement: Unconfigured state
While no usable provider is configured, agent features SHALL be disabled with guidance to
configure one, and non-agent features SHALL keep working.

#### Scenario: First launch
- **WHEN** the user opens Chat before configuring a provider
- **THEN** Chat explains that a model is needed and links to provider settings

### Requirement: Credential removal
The user SHALL be able to remove a stored key, after which it is no longer usable by the
app.

#### Scenario: Remove key
- **WHEN** the user removes a provider key
- **THEN** the key is deleted from the secure store and runs with that provider fail as unconfigured

### Requirement: Data destination disclosure
Provider settings SHALL state, for the selected provider, whether data leaves the machine
and where it is sent.

#### Scenario: Hosted provider selected
- **WHEN** the user selects a hosted provider
- **THEN** the settings state that redacted summaries are sent to that provider

#### Scenario: Local runtime selected
- **WHEN** the user selects the local runtime
- **THEN** the settings state that no data leaves the machine
