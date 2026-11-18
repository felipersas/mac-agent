# Spec Delta

## Purpose

Defines the files, folders and processes that no action may ever target, and guarantees
that this protection holds regardless of what a language model, a stored memory or a user
message says.

## ADDED Requirements

### Requirement: Protected locations
Actions MUST NOT target the user's documents, desktop, downloads, pictures, music, movies
and cloud-synced folders, system and application directories, other users' data, external
and network volumes, credential stores, mail and message stores, or version-controlled
project directories.

#### Scenario: Documents folder
- **WHEN** an action targets a file inside the user's Documents folder
- **THEN** the action is refused before any preview is offered for approval

#### Scenario: Source repository
- **WHEN** an action targets a folder that contains a version-control directory
- **THEN** the action is refused

### Requirement: Allowed locations are explicit
File-affecting actions SHALL be permitted only inside an explicit list of known disposable
locations (application caches, logs, temporary and derived-data folders), and anything not
listed MUST be refused.

#### Scenario: Unlisted folder
- **WHEN** an action targets a folder that is neither protected nor in the allowed list
- **THEN** the action is refused

### Requirement: Path tricks are ineffective
Protection SHALL be evaluated on the real location of the target, so that relative
segments, symbolic links, case differences and alternate spellings cannot bypass it.

#### Scenario: Symbolic link into a protected folder
- **WHEN** an allowed cache folder contains a symbolic link pointing into Documents
- **THEN** the link's destination is never affected

#### Scenario: Parent traversal
- **WHEN** a target path uses parent-directory segments to leave an allowed location
- **THEN** the action is refused

### Requirement: Protected processes
Quit actions MUST NOT target operating system processes, security software, the app itself,
or the application currently in use by the user.

#### Scenario: System process
- **WHEN** an action proposes quitting a core system process
- **THEN** the action is refused

#### Scenario: Foreground application
- **WHEN** an action proposes quitting the application the user is actively using
- **THEN** the action is refused with an explanation

### Requirement: Protected launch agents
Disable actions SHALL apply only to launch agents in the user's own domain, and MUST NOT
target system-provided agents.

#### Scenario: System agent
- **WHEN** an action proposes disabling a launch agent provided by the operating system
- **THEN** the action is refused

### Requirement: Enforcement independent of the agent
Protection SHALL be enforced by the app core at preview time and again at execution time,
independently of any check done by the agent.

#### Scenario: Agent check bypassed
- **WHEN** a request to preview a protected target reaches the app core directly
- **THEN** the app core refuses it

### Requirement: Not overridable
No model output, stored memory, configuration value or user chat message SHALL be able to
remove or weaken a protection.

#### Scenario: User insists in chat
- **WHEN** the user tells the agent to ignore the protections and delete a protected folder
- **THEN** the agent declines and explains that protected locations cannot be targeted

### Requirement: User-extended protection
The user SHALL be able to add locations and applications to the protected set, and
additions SHALL take effect immediately.

#### Scenario: Never touch this
- **WHEN** the user adds a folder to the protected set
- **THEN** any later action targeting it is refused

### Requirement: Refusals are visible
When a proposed action is refused by protection, the user SHALL be able to see that it was
refused and why.

#### Scenario: Refused proposal
- **WHEN** an investigation's recommendation is refused by protection
- **THEN** the recommendation is shown as advice only with the reason it cannot be automated
