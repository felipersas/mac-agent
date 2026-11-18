# Spec Delta

## Purpose

Defines how agent work is started, observed, bounded, cancelled and persisted, so that every
agent feature exposes the same observable lifecycle to the UI and to tests.

## ADDED Requirements

### Requirement: Runs and threads
The agent SHALL execute work as runs that belong to a thread, and SHALL persist thread
state so that a conversation continues after the app restarts.

#### Scenario: Conversation survives restart
- **WHEN** the user restarts the app and reopens a previous conversation
- **THEN** earlier messages are present and a follow-up question uses them as context

### Requirement: Event stream
Each run SHALL emit an ordered stream of typed events covering run start, step start and
end, tool call and result, answer text increments, usage, and run end or failure.

#### Scenario: Observing a run
- **WHEN** a client subscribes to a run that calls two tools
- **THEN** it receives a call and a result event for each tool, in order, before the run end

#### Scenario: Late subscriber
- **WHEN** a client subscribes after the run has already emitted events
- **THEN** it receives the earlier events first, then continues live

### Requirement: Cancellation
A run SHALL be cancellable at any time, and a cancelled run MUST stop consuming model
tokens promptly.

#### Scenario: User cancels
- **WHEN** the user cancels a run in progress
- **THEN** the run ends as cancelled within 2 seconds and no further model calls are made

### Requirement: Run budgets
Each run SHALL be limited by a maximum number of model calls, tool calls and tokens, and
SHALL end with a partial answer that states the limit was reached when a budget is exhausted.

#### Scenario: Tool-call budget exhausted
- **WHEN** a run reaches its tool-call limit before concluding
- **THEN** it stops calling tools and returns what it found, noting it was cut short

### Requirement: Failure reporting
A run that cannot complete SHALL end with a failure event carrying a user-readable reason,
and MUST NOT leave the thread in a state that blocks later runs.

#### Scenario: Provider rejects the key
- **WHEN** the model provider returns an authentication error
- **THEN** the run fails with a message pointing to provider settings and the thread stays usable

#### Scenario: Provider unreachable
- **WHEN** the network is down during a run
- **THEN** the run fails after bounded retries with a connectivity message

### Requirement: Usage accounting
The agent SHALL record, per run, the model used, input and output tokens and an estimated
cost, and SHALL make totals available per thread and per day.

#### Scenario: Cost after a run
- **WHEN** a run completes
- **THEN** its tokens and estimated cost are stored and returned with the run summary

### Requirement: One active run per thread
A thread SHALL have at most one active run; starting another MUST be rejected until the
active one ends or is cancelled.

#### Scenario: Double submit
- **WHEN** a second run is started on a thread with an active run
- **THEN** the request is rejected with a conflict error

### Requirement: Deterministic test mode
The agent SHALL be runnable with scripted model responses and in-memory system fakes, with
no network access and no access to the real machine.

#### Scenario: Offline test run
- **WHEN** a run executes in test mode
- **THEN** it completes with the scripted outcome and makes no network or system calls
