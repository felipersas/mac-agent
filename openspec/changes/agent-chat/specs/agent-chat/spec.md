# Spec Delta

## Purpose

Defines the conversational experience: asking the agent about the machine, reading
grounded answers with charts, and watching how the agent reached them.

## ADDED Requirements

### Requirement: Ask about the machine
The user SHALL be able to ask free-form questions about current and past behavior of the
Mac and receive an answer grounded in recorded data.

#### Scenario: Past slowdown
- **WHEN** the user asks why the Mac was slow yesterday afternoon
- **THEN** the answer names the applications responsible, the time window and the evidence

#### Scenario: Question outside recorded history
- **WHEN** the user asks about a period before any data was recorded
- **THEN** the answer says no data exists for that period instead of guessing

### Requirement: Streaming answers
Answers SHALL appear incrementally as they are produced, and the user SHALL be able to stop
a response in progress.

#### Scenario: Stop generating
- **WHEN** the user presses Stop during an answer
- **THEN** generation ends and the partial answer remains visible and marked as stopped

### Requirement: Evidence in answers
Every factual claim about resource usage in an answer SHALL be traceable to a tool result
of the same run, viewable by the user.

#### Scenario: Checking a claim
- **WHEN** the user inspects an answer stating an application averaged a CPU value
- **THEN** the tool result containing that value is reachable from the answer

### Requirement: Inline charts
Answers SHALL be able to include interactive charts, and a chart SHALL offer opening the
same range in History.

#### Scenario: Open in History
- **WHEN** the user chooses "Open in History" on a chart in an answer
- **THEN** History opens at the chart's time range

### Requirement: Agent trace panel
The user SHALL be able to open a panel showing the run's steps as they happen: the current
step, each tool call with its input and result, elapsed time, and token usage.

#### Scenario: Watching a run
- **WHEN** a run is in progress and the trace panel is open
- **THEN** the current step is highlighted and tool calls appear as they occur

#### Scenario: Reviewing a past run
- **WHEN** the user selects an earlier answer
- **THEN** the trace panel shows the steps of the run that produced it

### Requirement: Conversations
The user SHALL be able to start new conversations, return to previous ones, rename and
delete them.

#### Scenario: Delete conversation
- **WHEN** the user deletes a conversation
- **THEN** its messages and run records are removed from the machine

### Requirement: Suggested questions
An empty conversation SHALL offer example questions relevant to the machine's recent
history.

#### Scenario: Starting point
- **WHEN** the user opens a new conversation
- **THEN** at least three example questions are offered and selecting one sends it

### Requirement: Errors and limits are explained
When a run fails or is cut short by a budget, the chat SHALL say what happened and offer a
relevant next step.

#### Scenario: Budget reached
- **WHEN** a run ends because a budget was exhausted
- **THEN** the answer is marked as incomplete and the user can ask it to continue

### Requirement: Cost visibility
Each answer SHALL show the tokens and estimated cost of the run that produced it.

#### Scenario: Cost shown
- **WHEN** an answer completes
- **THEN** its token count and estimated cost are visible on demand
