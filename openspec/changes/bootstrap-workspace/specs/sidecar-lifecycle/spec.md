# Spec Delta

## Purpose

Defines how the desktop app starts, authenticates, monitors and stops the local agent
sidecar process, so that only this app can reach the agent and the UI always knows whether
the agent is available.

## ADDED Requirements

### Requirement: Sidecar starts with the app
The app SHALL start the agent sidecar automatically at launch and SHALL consider it ready
only after the sidecar reports the port it is listening on.

#### Scenario: Normal launch
- **WHEN** the user opens the app
- **THEN** the sidecar is running and reported ready within 5 seconds

#### Scenario: Sidecar fails to start
- **WHEN** the sidecar does not report ready within 10 seconds
- **THEN** the app shows the agent as unavailable and remains usable for non-agent features

### Requirement: Loopback-only listening
The sidecar SHALL accept connections only on the loopback interface and SHALL choose a free
port at each launch.

#### Scenario: Connection from another machine
- **WHEN** a host on the local network attempts to connect to the sidecar port
- **THEN** the connection is refused

### Requirement: Per-launch authentication
The sidecar SHALL reject any request that does not carry the authentication token generated
for the current app launch. The token MUST NOT be passed through command-line arguments or
environment variables.

#### Scenario: Request without token
- **WHEN** a local process calls any sidecar endpoint without the token
- **THEN** the sidecar responds with an unauthorized error and performs no work

#### Scenario: Token from a previous launch
- **WHEN** a request uses the token of an earlier app launch
- **THEN** the sidecar responds with an unauthorized error

### Requirement: Origin restriction
The sidecar SHALL only allow browser-originated requests from the app's own webview origin.

#### Scenario: Request from a web page
- **WHEN** a page open in the user's browser sends a request to the sidecar
- **THEN** the request is rejected regardless of the token it carries

### Requirement: Endpoint discovery
The UI SHALL obtain the sidecar address and token from the app core, and SHALL NOT read them
from disk or from a fixed port.

#### Scenario: UI connects after launch
- **WHEN** the UI loads and the sidecar is ready
- **THEN** the UI receives the current address and token and its health check succeeds

### Requirement: Health reporting
The app SHALL expose the agent state as one of starting, ready, restarting or unavailable,
and the UI SHALL display it.

#### Scenario: Agent becomes unavailable
- **WHEN** the sidecar stops responding to health checks
- **THEN** the UI shows the agent as restarting or unavailable within 10 seconds

### Requirement: Crash recovery
The app SHALL restart a crashed sidecar with increasing delay, and SHALL stop retrying after
5 consecutive failures until the user asks to retry.

#### Scenario: Single crash
- **WHEN** the sidecar process exits unexpectedly once
- **THEN** it is restarted with a new token and the UI reconnects without user action

#### Scenario: Crash loop
- **WHEN** the sidecar fails 5 times in a row
- **THEN** the app stops restarting it and offers a manual retry

### Requirement: Clean shutdown
The sidecar SHALL exit when the app quits and SHALL exit on its own if the app process
disappears.

#### Scenario: App quits
- **WHEN** the user quits the app
- **THEN** no sidecar process remains after 3 seconds

#### Scenario: App is force-killed
- **WHEN** the app process is killed without a clean shutdown
- **THEN** the sidecar exits on its own within 5 seconds
