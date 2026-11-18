# ADR 0001: pnpm workspace with four packages

Status: accepted (2026-11-18)

## Context

The project has three runtimes (Rust core, TypeScript agent sidecar, React UI) and an eval
harness that must run the agent without the desktop app.

## Decision

One repository, pnpm workspaces:

- `apps/desktop`: Tauri app (`src-tauri/` Rust, `src/` React).
- `packages/agent`: the sidecar. Runs standalone; no dependency on the desktop app.
- `packages/shared`: zod schemas and generated IPC types. Depends on nothing in the repo.
- `packages/evals`: eval harness. Depends on `agent` and `shared`.

Packages export TypeScript source directly (`exports: ./src/index.ts`) and imports use
explicit `.ts` extensions. Node 24+ runs it with native type stripping, Vite and Bun bundle
it, so there is no build step between packages.

## Consequences

- `erasableSyntaxOnly` is on: no enums, namespaces or parameter properties.
- The agent can be tested and evaluated in CI on Linux without Tauri.
- Considered and rejected: a single package (agent would be coupled to the UI build) and
  separate repositories (versioning overhead for a solo project).
