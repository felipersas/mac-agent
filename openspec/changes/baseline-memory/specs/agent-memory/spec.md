# Spec Delta

## Purpose

Defines what the agent remembers from the user across conversations, how those memories
influence its behavior, and the control the user keeps over them.

## ADDED Requirements

### Requirement: Feedback on findings
The user SHALL be able to mark an anomaly, finding or recommendation as expected, useful or
wrong, with an optional note, and the app SHALL remember it.

#### Scenario: Mark as expected
- **WHEN** the user marks an anomaly about an application as expected
- **THEN** the feedback is stored with the application, the kind of anomaly and the usage level involved

### Requirement: Remembered preferences from conversation
When the user states a lasting preference or fact in chat, the agent SHALL offer to remember
it and SHALL store it only after the user confirms.

#### Scenario: Stated preference
- **WHEN** the user says a tool is expected to use a lot of CPU during builds
- **THEN** the agent asks whether to remember this and stores it only if the user agrees

#### Scenario: Passing remark
- **WHEN** the user mentions something that applies only to the current question
- **THEN** nothing is stored

### Requirement: Memory changes behavior
Remembered feedback SHALL reduce repeat notifications for conditions marked expected, and
SHALL be taken into account in investigations and reports.

#### Scenario: Expected condition recurs
- **WHEN** a condition previously marked expected recurs at a similar level
- **THEN** no notification is sent

#### Scenario: Expected condition worsens
- **WHEN** a condition marked expected recurs at a much higher level than when it was marked
- **THEN** it is flagged again, noting it exceeds what was accepted

#### Scenario: Investigation uses memory
- **WHEN** an investigation encounters a heavy application the user marked as expected
- **THEN** it is not blamed without additional evidence, and the conclusion mentions the preference

### Requirement: Memory is attributed
When a memory influenced an answer, finding or suppression, the app SHALL indicate which
memory was used.

#### Scenario: Why was this not flagged
- **WHEN** the user views a condition that was suppressed
- **THEN** the memory responsible for the suppression is shown

### Requirement: Memory view
The user SHALL be able to see every stored memory with its origin and date, edit its text,
and delete it.

#### Scenario: Delete a memory
- **WHEN** the user deletes a memory
- **THEN** it no longer influences detection, investigations or reports

### Requirement: Export and wipe
The user SHALL be able to export all memory to a readable file and to wipe all memory.

#### Scenario: Wipe
- **WHEN** the user confirms wiping memory
- **THEN** all memories are removed and behavior returns to defaults

### Requirement: Memory cannot weaken safety
Memory MUST NOT approve actions, lift or narrow protections, or change which action types
exist, whatever its content.

#### Scenario: Memory claims a folder is disposable
- **WHEN** a memory states that a protected folder may be deleted
- **THEN** actions targeting that folder are still refused

#### Scenario: Memory claims approval is unnecessary
- **WHEN** a memory states that the user does not want to be asked
- **THEN** every action still requires approval

### Requirement: Memory is local
Memories SHALL be stored on the machine only, and only the memories relevant to a run
SHALL be included, redacted, in model requests.

#### Scenario: Unrelated memories
- **WHEN** a run concerns battery drain
- **THEN** memories about unrelated applications are not sent to the model

### Requirement: Conflicting and stale memories
When a new memory contradicts an existing one, the newer SHALL take precedence and the
older SHALL be marked superseded; memories about applications no longer present SHALL be
marked inactive.

#### Scenario: Changed mind
- **WHEN** the user marks as wrong a condition they earlier marked as expected
- **THEN** the earlier memory is superseded and the condition is flagged again
