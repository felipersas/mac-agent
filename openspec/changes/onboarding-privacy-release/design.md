# Design

## Context

Last change. Everything functional exists; this change makes it installable, explainable
and presentable. It reuses the eval history generator (demo mode), the model-call payload
store from `agent-chat` (ledger), and ADR 0003 (sidecar binary to sign).

## Goals / Non-Goals

**Goals:**
- A stranger can install, understand and try the app in under five minutes.
- Privacy claims are checkable inside the app.
- One tagged commit produces a notarized release with its evidence attached.

**Non-Goals:**
- Mac App Store (sandboxing is incompatible with this app's purpose). Silent auto-update.

## Decisions

**D1. Permissions module (Rust).** `permissions::status()` returns a typed map for Full
Disk Access (probe by attempting to read a TCC-protected path), Automation (per-target,
checked lazily), Notifications (plugin API). Re-checked on window focus. Deep links via
`x-apple.systempreferences:` URLs. Each feature reads the status and renders its degraded
state; no feature assumes a permission.

**D2. Onboarding.** `features/onboarding`: five steps (Welcome and what is recorded →
Permissions → Model → Launch at login → Done), each skippable, state persisted in settings.
Model step reuses the provider settings component and offers "Use a local model" and "Skip
for now".

**D3. Demo mode.** A second database set (`demo/metrics.db`, `demo/agent.db`) generated on
demand by the eval history generator with a curated persona and three injected incidents.
A global `dataSource: real | demo` switch selects which files Rust commands and the sidecar
open; the collector keeps writing to the real DB regardless. In demo mode the Rust action
executor is forced to the sandbox implementation, so approvals are simulated. A persistent
banner labels the mode. Demo mode can run with scripted model responses (no key needed) for
three canned questions, or with a real model.

**D4. Outbound ledger.** A view over `model_call` (destination host, time, bytes, purpose,
payload) plus rows written by the tracing exporter and the update check. Network egress in
the sidecar goes through one `fetch` wrapper that records to the ledger and enforces
local-only mode (allow only loopback destinations). A test asserts no other module performs
network calls (lint rule on `fetch`/`http` imports outside the wrapper).

**D5. Local-only mode.** A setting enforced in the egress wrapper and in Rust (update check
disabled). With a hosted provider selected, run creation returns a typed error the UI turns
into guidance.

**D6. External tracing.** LangSmith via environment configuration applied only when the
setting is on; key stored in the Keychain like provider keys; confirmation dialog lists
what is sent (prompts, tool results, already redacted). Recorded in the ledger.

**D7. Deletion.** Rust command `delete_data(scope[])` for `metrics | conversations |
reports | memory | ledger | all`. `all` stops the sidecar, removes the app data directory,
deletes Keychain entries, unregisters the login item, restarts into first-run. Paths are
constants derived from the app's own identifiers; no user-supplied path is accepted.

**D8. Launch at login.** Tauri autostart plugin (`SMAppService`), started hidden.

**D9. Packaging.** Universal binary (`aarch64` + `x86_64`) via `tauri build --target
universal-apple-darwin`; the sidecar is built for both architectures per ADR 0003 and
signed as a nested binary with hardened runtime and the minimal entitlements it needs.
Notarization through `notarytool` in CI, stapled to the `.dmg`. Minimum macOS 13.

**D10. Release workflow.** On tag `v*`: lint, tests, replay evals, safety suite → build →
sign → notarize → staple → upload `.dmg` and `results/` artifacts to a GitHub Release whose
notes are generated from Conventional Commits. Secrets: Developer ID certificate, notary
credentials. Update check: Tauri updater in "notify only" mode against the GitHub Releases
manifest.

**D11. README and naming.** README order: one-line pitch, 60-second demo GIF, what makes it
different, results tables (diagnostic evals, safety, learning curve, collector overhead),
architecture diagram, how the LangGraph graphs work, LangGraph versus Mastra notes, install,
privacy, limitations. The final name is chosen here and applied with one rename commit
(bundle identifier, data directory name with a migration from the provisional one).

## Risks / Trade-offs

- [Apple Developer Program costs money] → documented fallback: unsigned build with manual
  "Open Anyway" instructions, clearly marked as such in the release notes.
- [Signing a nested sidecar binary is error-prone] → verify with `codesign --verify --deep`
  and `spctl -a` in CI; test install on a second user account.
- [Bundle identifier rename orphans existing data] → one-time migration that moves the old
  data directory and Keychain entries.
- [Demo mode confused with real data] → persistent banner, separate files, simulated actions.

Privacy: this change reduces exposure; the only new outbound request is the update check.
Cost: none beyond CI minutes and the developer account.

## Open Questions

- Final product name and icon (needed before D11's rename task, not before the rest).
- Whether to pay for a Developer ID or ship the documented unsigned fallback.
