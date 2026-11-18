# ADR 0002: the agent runs as a sidecar process, not inside the webview

Status: accepted (2026-11-18)

## Context

The LangGraph agent could run inside the Tauri webview, calling Tauri commands as tools,
or as a separate process supervised by the Rust core.

## Decision

A separate sidecar process, spawned and supervised by Rust.

- **Handshake over stdio.** Rust writes `{type:"init", token, allowedOrigins}` on stdin;
  the sidecar binds `127.0.0.1:0` and answers `{type:"ready", port}` on stdout. The token
  never appears in argv or the environment.
- **Data over HTTP.** The UI gets `{baseUrl, token}` from a Tauri command and calls the
  sidecar with a bearer token. Browser origins other than the app's webview are rejected.
- **Liveness.** The sidecar sends a heartbeat line every 2s; 8s of silence means hung.
  Rust restarts it with exponential backoff (0.5s to 8s), a new token each time, and gives
  up after 5 consecutive failures until the user retries.
- **Parent death.** The sidecar exits when stdin closes, so it cannot outlive the app even
  if the app is force-killed.

## Consequences

- The agent keeps working when the window is closed (background reports, anomaly checks).
- The agent is runnable and testable without Tauri.
- Cost: a second process, a packaging step (ADR 0003), and a local port protected by a
  token and an origin check.
- Rejected: in-webview agent (dies with the window, no background work); fixed port
  (collisions); Unix socket (webview `fetch` cannot reach it).
