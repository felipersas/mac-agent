# ADR 0003: ship the sidecar as a Bun-compiled executable

Status: accepted (2026-11-18)

## Context

The sidecar is TypeScript and must ship inside the app with no runtime installed by the
user. It also needs SQLite (checkpoints, memory, runs). A one-day spike compared options.

## Spike results (Bun 1.3.3, Node 26.5, macOS arm64)

| Check                                                                                             | Result                                                                                                  |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `bun build --compile` of the sidecar, run standalone                                              | works: handshake, `/health`, exits on stdin close                                                       |
| Same binary bundled by `tauri build` as `externalBin`                                             | works: release app starts it, reaches ready, stops it on quit                                           |
| `bun:sqlite` inside a compiled binary                                                             | works                                                                                                   |
| `@langchain/langgraph-checkpoint-sqlite` 1.1.1 (uses `better-sqlite3`) under Bun, compiled or not | **fails**: `Could not find module root given file: "/$bunfs/root/..."` (native addon cannot be located) |
| `node:sqlite` built into Node 26                                                                  | works                                                                                                   |

Binary size: about 60 MB; the whole `.app` is 62 MB.

## Decision

1. Package the sidecar with `bun build --compile` (`packages/agent/scripts/build-sidecar.sh`),
   output named with the Rust target triple for Tauri's `externalBin`.
2. Do not use native Node addons in the sidecar. SQLite access goes through a small
   `SqlDriver` interface with two adapters: `bun:sqlite` (compiled binary) and
   `node:sqlite` (development with Node and tests with Vitest).
3. The LangGraph checkpointer is our own `BaseCheckpointSaver` implementation on top of
   `SqlDriver`, adapted from the official SQLite saver. It is implemented in the
   `agent-chat` change.

## Consequences

- One command builds a self-contained sidecar; no native modules to sign or rebuild.
- Two SQLite adapters must be kept behaviorally identical: a shared contract test suite
  runs against both (Node in Vitest, Bun via a small script in CI).
- We own a checkpointer and must track upstream schema changes.
- Rejected: Node single-executable application or bundled Node runtime with
  `better-sqlite3` as a resource (extra native binary to sign per architecture, larger).
- Not yet verified: the `x86_64-apple-darwin` build and the release webview origin
  (`tauri://localhost`) reaching the sidecar from the UI. Both are checked in
  `onboarding-privacy-release` and by the manual check below.
