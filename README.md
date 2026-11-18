# Mac Agent (working name)

A local-first macOS app with an AI agent that monitors your Mac, explains why it is slow,
and proposes safe, reversible fixes that you approve. Built with Tauri, Rust, React and
LangGraph.js.

Status: early development. See [docs/roadmap.md](docs/roadmap.md) for the plan and
`openspec/changes/` for the specification of each step.

## Requirements

- macOS, Xcode command line tools
- Node 24+, pnpm 11+, Bun 1.3+, Rust stable

## Commands

```sh
pnpm install        # install dependencies and git hooks
pnpm dev            # run the app (Rust core + sidecar + UI) in development
pnpm build          # compile the sidecar and build the release .app
pnpm lint           # Biome lint and format check
pnpm format         # apply Biome fixes
pnpm typecheck      # TypeScript, all packages
pnpm test           # Vitest, all packages
```

Rust checks run from `apps/desktop/src-tauri`:

```sh
cargo fmt --check
cargo clippy --all-targets -- -D warnings
cargo test          # also regenerates packages/shared/src/ipc/bindings.ts
```

## Layout

```
apps/desktop        Tauri app: src-tauri/ (Rust core), src/ (React UI)
packages/agent      agent sidecar (HTTP on loopback, started by the Rust core)
packages/shared     zod schemas and generated Rust <-> TypeScript types
packages/evals      evaluation harness
docs/adr            architecture decision records
openspec            specs and planned changes
```
