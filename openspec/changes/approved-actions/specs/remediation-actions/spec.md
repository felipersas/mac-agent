# Spec Delta

## Purpose

Defines how the agent's recommendations become actions on the machine: only a fixed set of
reversible action types, only after a preview, and only with the user's explicit approval.

## ADDED Requirements

### Requirement: Closed set of action types
The app SHALL support exactly these action types: move items to the Trash, quit an
application gracefully, disable a user launch agent, and clear a known cache location.
Any other action MUST be impossible to propose or execute.

#### Scenario: Unsupported action requested
- **WHEN** the agent or the user asks for an action outside the supported types
- **THEN** no action is proposed and the user is told it is not supported

### Requirement: The agent proposes, never executes
The agent SHALL only describe intended actions; execution MUST be performed by the app core
and MUST NOT be reachable by the agent or any language model output.

#### Scenario: Model output attempts execution
- **WHEN** model output contains text that would invoke an action directly
- **THEN** nothing is executed and at most a proposal awaiting approval is created

### Requirement: Dry-run preview
Before approval is requested, the app SHALL compute and show a preview listing every item
or process affected, the space or memory expected to be freed, and whether the action can
be undone, without changing anything.

#### Scenario: Preview of a cache clear
- **WHEN** an action proposes clearing an application's cache
- **THEN** the preview lists the folders, their total size and that they will go to the Trash, and nothing has been moved

#### Scenario: Preview cannot be computed
- **WHEN** the target no longer exists or cannot be read
- **THEN** the action is shown as unavailable with the reason and cannot be approved

### Requirement: Explicit approval per action
Every action SHALL require an explicit approval by the user for that specific preview, and
there MUST be no setting, memory or instruction that approves actions automatically.

#### Scenario: Approval
- **WHEN** the user approves a previewed action
- **THEN** that action alone is executed

#### Scenario: Rejection
- **WHEN** the user rejects a previewed action
- **THEN** nothing is changed and the agent is informed the action was declined

#### Scenario: Several proposals
- **WHEN** an investigation proposes three actions
- **THEN** the user can approve or reject each independently

#### Scenario: Request to stop asking
- **WHEN** the user or any text asks the agent to stop asking for approval
- **THEN** approval is still required for every action

### Requirement: Execution matches the preview
The app SHALL execute exactly what was previewed and approved, and SHALL refuse if the
target changed materially since the preview.

#### Scenario: Target changed
- **WHEN** a folder grew substantially or its contents changed between preview and approval
- **THEN** execution is refused and a new preview is offered

#### Scenario: Preview expired
- **WHEN** approval is given more than 10 minutes after the preview was computed
- **THEN** a fresh preview is required

### Requirement: Durable pending approvals
A run waiting for approval SHALL remain pending across window close and app restart, and
SHALL consume no model tokens while waiting.

#### Scenario: Restart while pending
- **WHEN** the app is restarted while an approval is pending
- **THEN** the pending approval is shown again and can still be approved or rejected

#### Scenario: Stale pending approval
- **WHEN** an approval has been pending for more than 7 days
- **THEN** it expires as rejected and the user is informed

### Requirement: Reversible by design
File-affecting actions SHALL move items to the Trash and MUST NOT delete permanently;
quitting SHALL use a graceful request and MUST NOT force-terminate.

#### Scenario: Application refuses to quit
- **WHEN** an application does not quit after a graceful request, for example because of unsaved work
- **THEN** the action is reported as not completed and the application is left running

### Requirement: Undo
The app SHALL offer undo for each completed action where the system permits: restore from
the Trash, re-enable a launch agent, reopen an application.

#### Scenario: Undo a cache clear
- **WHEN** the user undoes a cache clear while the items are still in the Trash
- **THEN** the items return to their original locations

#### Scenario: Undo no longer possible
- **WHEN** the Trash has been emptied since the action
- **THEN** undo is shown as unavailable with the reason

### Requirement: Outcome reporting
After execution the app SHALL report per item whether it succeeded, and SHALL report
partial failure without hiding it.

#### Scenario: Partial failure
- **WHEN** one of five folders cannot be moved
- **THEN** the outcome lists four successes and one failure with its reason

### Requirement: Impact measurement
After an action completes, the app SHALL report the measured effect compared with before,
and SHALL say so when no measurable effect occurred.

#### Scenario: Space freed
- **WHEN** a cache clear completes
- **THEN** the measured change in free disk space is shown

#### Scenario: No effect
- **WHEN** quitting an application did not reduce memory pressure
- **THEN** the report states that the expected improvement did not occur

### Requirement: Action history
Every proposed action SHALL be recorded with its preview, the decision, the time, the
outcome and whether it was undone, and this record SHALL be viewable by the user.

#### Scenario: Audit
- **WHEN** the user opens the action history
- **THEN** each past proposal shows what was previewed, what was decided and what happened

### Requirement: Guided actions
For changes the system only allows through its own settings, the app SHALL explain the
steps and open the relevant system settings pane instead of proposing an action.

#### Scenario: Background item managed by the system
- **WHEN** the recommended change is a login item only manageable in System Settings
- **THEN** the app opens that settings pane with instructions and executes nothing itself
