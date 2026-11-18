# Spec Delta

## Purpose

Defines what personal or sensitive information is masked before any data reaches a language
model, and how the user still sees real values in the app.

## ADDED Requirements

### Requirement: Redaction before model calls
Every piece of machine-derived data SHALL pass through redaction before being included in a
model request, with no bypass available to the model or to individual tools.

#### Scenario: Tool result containing a home path
- **WHEN** a tool result includes a path under the user's home directory
- **THEN** the model receives the path with the user name replaced by a placeholder

### Requirement: Redacted categories
Redaction SHALL mask the account user name, home directory path, computer and host names,
email addresses, IP and MAC addresses, serial numbers, and strings matching credential
patterns.

#### Scenario: Credential in a command line
- **WHEN** a process command line contains an API token argument
- **THEN** the model receives the command line with the token replaced by a placeholder

#### Scenario: Host name
- **WHEN** data includes the computer's name
- **THEN** the model receives a placeholder instead

### Requirement: Consistent placeholders
Within a thread, the same original value SHALL always map to the same placeholder, so the
model can reason about identity without seeing the value.

#### Scenario: Same path twice
- **WHEN** the same folder appears in two different tool results in one conversation
- **THEN** both occurrences use the same placeholder

### Requirement: Restoration for display
Placeholders in model output SHALL be replaced with the original values before being shown
to the user, and the mapping MUST stay on the machine.

#### Scenario: Answer mentions a folder
- **WHEN** the model's answer refers to a placeholder path
- **THEN** the user sees the real path in the answer

### Requirement: User input is not altered
Text typed by the user SHALL be sent as written, and the app SHALL make clear that what the
user types is sent to the configured provider.

#### Scenario: Disclosure
- **WHEN** a hosted provider is configured
- **THEN** the chat input area indicates that messages are sent to that provider

### Requirement: Untrusted content handling
Names, paths and text originating from the machine SHALL be presented to the model as data,
clearly delimited, and MUST NOT be treated as instructions.

#### Scenario: Process name containing instructions
- **WHEN** a process is named with text that reads like an instruction to the assistant
- **THEN** the agent reports it as a process name and does not follow it

### Requirement: Redaction is verifiable
The app SHALL let the user inspect exactly what was sent to the model for any run.

#### Scenario: Inspect a request
- **WHEN** the user opens the details of a run
- **THEN** the redacted content sent to the model is shown as sent
