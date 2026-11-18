# Proposal

## Why

The repository is empty apart from OpenSpec config. Every later change needs a working
monorepo, enforced code standards, CI, a Tauri app that launches, and a proven way to ship
and talk to the TypeScript agent sidecar. Proving the sidecar packaging now removes the
largest technical risk in the project before any feature depends on it.

## What Changes

- Create the pnpm workspace: `apps/desktop`, `packages/agent`, `packages/shared`,
  `packages/evals`, with strict TypeScript and a shared base config.
- Add Biome, rustfmt, clippy (`-D warnings`), lefthook hooks, Vitest and `cargo test`.
- Add GitHub Actions CI (lint, typecheck, tests for TS and Rust) on macOS runners.
- Scaffold a Tauri 2 app that opens an empty window.
- Add a minimal agent sidecar: an HTTP server on `127.0.0.1` that the Rust core spawns,
  authenticates with a per-launch token, health-checks, restarts on crash and stops on quit.
- Establish the stdio control channel between Rust and the sidecar.
- Wire `tauri-specta` so Rust command types are generated into `packages/shared`.
- Run a packaging spike and record the outcome as an ADR: how the sidecar is compiled into
  a distributable binary and which SQLite driver it can use there.
- Add `docs/adr/` with the first ADRs (monorepo layout, sidecar over in-webview agent).

User-visible outcome: `pnpm dev` opens the app window and a status indicator shows the
agent sidecar as connected.

Out of scope: any metric collection, any LLM call, any real UI beyond the status indicator,
code signing and notarization (see `onboarding-privacy-release`).

This change does not touch write actions or the safety invariants.

## Capabilities

### New Capabilities
- `sidecar-lifecycle`: how the agent sidecar process is started, authenticated, health-checked,
  restarted and stopped, and how the UI discovers its endpoint.

### Modified Capabilities

None.

## Impact

- New: entire repository layout, root tooling config, CI workflow.
- New dependencies: Tauri 2, tauri-specta, React, Vite, a small HTTP server library for the
  sidecar, zod, Biome, lefthook, Vitest.
- No external services. No data leaves the machine.
