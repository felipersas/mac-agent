# Tasks

## 1. Workspace and tooling

- [x] 1.1 Run `git init`, add `.gitignore`, create `pnpm-workspace.yaml` and the four package folders with `package.json`; verify `pnpm install` succeeds
- [x] 1.2 Add `tsconfig.base.json` (strict, noUncheckedIndexedAccess) extended by every package; verify `pnpm -r typecheck` passes
- [x] 1.3 Add root `biome.json` (lint + format, no default exports rule, kebab-case filenames); verify `pnpm biome check .` passes
- [x] 1.4 Add Vitest to `agent`, `shared`, `evals` with one placeholder test each; verify `pnpm -r test` passes
- [x] 1.5 Add `lefthook.yml` running biome, typecheck and clippy on staged files; verify a commit with a lint error is blocked

## 2. Tauri shell

- [x] 2.1 Scaffold Tauri 2 + React + Vite in `apps/desktop`; verify `pnpm dev` opens an empty window
- [x] 2.2 Create Rust module skeleton (`collector`, `store`, `actions`, `commands`, `sidecar`) with `thiserror` error type; verify `cargo clippy -- -D warnings` and `cargo test` pass
- [x] 2.3 Wire `tauri-specta` exporting bindings to `packages/shared/src/ipc/`; verify a sample `app_version` command is callable from React with generated types

## 3. Sidecar process

- [x] 3.1 Implement the sidecar entry point: read `init` line from stdin, bind `127.0.0.1:0`, print `ready`; verify with a Vitest integration test that spawns it
- [x] 3.2 Add bearer-token middleware (constant-time compare) and CORS restricted to the webview origin; verify tests for missing token, wrong token and foreign origin return errors
- [x] 3.3 Add `GET /health` returning version and uptime; verify by test
- [x] 3.4 Exit when stdin closes; verify by a test that closes stdin and asserts process exit within 5 seconds
- [x] 3.5 Define the control-channel message schemas (zod) in `packages/shared`; verify unit tests for parse and reject of malformed lines

## 4. Sidecar supervision in Rust

- [x] 4.1 Spawn the sidecar from the `sidecar` module, send the token, parse `ready`; verify by `cargo test` using a stub sidecar script
- [x] 4.2 Implement the state machine and backoff restart (new token per restart, stop after 5 failures); verify by unit tests with a fake process spawner trait
- [x] 4.3 Expose `get_sidecar_endpoint` and `retry_sidecar` commands plus a state-changed event; verify generated TS types exist
- [x] 4.4 Kill the child on app exit; verify manually that no sidecar process remains after quitting and after `kill -9` of the app
- [ ] 4.5 Add a status indicator in the React window showing the agent state and a retry button; verify it reaches "ready" on launch and "unavailable" when the sidecar binary is removed

## 5. Packaging spike

- [x] 5.1 Build the sidecar with each candidate from design D7 and run it inside a `tauri build` output; record which start, open a SQLite file and serve `/health`
- [x] 5.2 Test whether the LangGraph SQLite checkpointer loads under the winning candidate; record the result
- [x] 5.3 Write `docs/adr/0003-sidecar-packaging.md` with the decision and add the build script; verify `pnpm build` produces an app whose sidecar reaches "ready"

## 6. CI and docs

- [ ] 6.1 Add GitHub Actions workflow: Linux job (biome, typecheck, vitest) and macOS job (rustfmt check, clippy, cargo test, stale-bindings check); verify it passes on a PR
- [x] 6.2 Write ADR 0001 (monorepo layout) and ADR 0002 (sidecar over in-webview agent) and a README stub with dev commands; verify the documented commands run as written

## 7. Integration check

- [ ] 7.1 From a clean clone, run install, dev and build; verify every scenario in `specs/sidecar-lifecycle/spec.md` manually and note results in the PR
