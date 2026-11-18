# Design

## Context

Greenfield repository. Tooling available on the dev machine: Node 26, pnpm, bun, cargo.
See proposal.md for motivation. The sidecar handshake defined here is a cross-change
contract (docs/roadmap.md).

## Goals / Non-Goals

**Goals:**
- One command (`pnpm dev`) runs Rust core, sidecar and UI with hot reload for the TS parts.
- A sidecar process model that is secure by default and testable without Tauri.
- A recorded decision on sidecar packaging before features depend on it.

**Non-Goals:**
- Signed or notarized builds. Auto-update. Windows or Linux support.

## Decisions

**D1. Repository layout: pnpm workspace with four packages.**
`apps/desktop` (Tauri + React), `packages/agent`, `packages/shared`, `packages/evals`.
`shared` has no runtime dependency on the others. Alternative: single package. Rejected
because the agent must be runnable and testable without the desktop app (evals, CI).

**D2. Handshake over stdio, data over HTTP.**
Rust spawns the sidecar and writes one JSON line on stdin: `{type:"init", token}`. The
sidecar binds `127.0.0.1:0`, then prints `{type:"ready", port}` on stdout. Rust stores
`{port, token}` and serves them to the UI through a typed Tauri command. All later control
messages reuse the same JSON-lines channel (later changes add secrets, notifications,
pending-approval count). Alternatives: token in argv or env (visible in `ps`, rejected);
fixed port (collisions, rejected); Unix socket (webview `fetch` cannot reach it, rejected).

**D3. Auth and origin.** Every route requires `Authorization: Bearer <token>`, compared in
constant time. CORS allows only the Tauri webview origin. Because `EventSource` cannot send
headers, the UI will consume SSE through `fetch` + stream reader (used from `agent-chat` on).

**D4. Parent-death detection.** The sidecar exits when stdin closes. Rust also kills the
child on app exit. This covers both clean quit and force-kill without polling PIDs.

**D5. Restart policy.** Exponential backoff 0.5s, 1s, 2s, 4s, 8s; a new token per restart;
state machine `starting | ready | restarting | unavailable` emitted as a Tauri event.

**D6. Typed IPC.** `tauri-specta` exports bindings to `packages/shared/src/ipc/` at build
time; a CI step fails if the generated file is stale.

**D7. Packaging spike (time-boxed to one day).** Candidates, in order of preference:
1. `bun build --compile` single binary, using `bun:sqlite` behind our own storage adapter.
2. Node single-executable application plus native SQLite addon shipped as a resource.
3. Plain Node runtime bundled as a resource with the built JS.
Acceptance: a release build of the app starts the sidecar, which opens a SQLite file and
serves `/health`. The winner is recorded in `docs/adr/0003-sidecar-packaging.md`. The
hexagonal ports keep the agent independent of the SQLite driver, so the choice does not
leak into graph code. Until the spike lands, dev mode runs the sidecar with `tsx`.

**D8. HTTP library.** Hono on the Node/Bun built-in server: tiny, typed, runs on both
runtimes, which keeps D7 open.

## Risks / Trade-offs

- [The LangGraph SQLite checkpointer depends on a native addon that may not survive option 1]
  → the spike explicitly tests it; fallback is a thin custom checkpointer on `bun:sqlite`
  or option 2.
- [tauri-specta for Tauri 2 is pre-1.0] → pin the exact version; the generated file is
  committed, so a breakage is visible in review.
- [macOS-only CI minutes are expensive] → run Rust and packaging jobs on macOS, TS-only
  jobs on Linux.

## Open Questions

- Which accent color and app icon to use. Deferred to `app-shell-dashboard`.
