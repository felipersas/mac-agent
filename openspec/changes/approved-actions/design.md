# Design

## Context

Builds on `investigation-reports` (recommendations carry an inert `actionIntent`) and
`agent-chat` (`ActionPort`, events, reserved `interrupt.*` events). The project context
fixes the trust model: the sidecar proposes, the UI brokers, Rust previews and executes,
and Rust is the single enforcement point.

## Goals / Non-Goals

**Goals:**
- Make an unsafe action structurally impossible, not merely unlikely.
- Use `interrupt()` and `Command({resume})` with a durable checkpointer as intended.
- Every action reversible, audited and measured.

**Non-Goals:**
- Auto-approval of any kind. Root-privileged operations. Permanent deletion.

## Decisions

**D1. Trust boundaries.**
```
model → [agent policy gate] → interrupt(proposals) → UI
UI → Rust preview_action(intent) → Plan{id, items, bytes, reversible, fingerprint, expiresAt}
user approves → UI → Rust execute_plan(planId) → Outcome
UI → POST /runs/:id/resume {decisions, outcomes} → graph continues
```
The sidecar holds no capability to change the machine. A compromised or confused model can
at worst produce a proposal, which is filtered by the gate and then by Rust. Alternative:
sidecar calls Rust directly over the control channel. Rejected: it would create an
execution path with no human in it.

**D2. Action intents (closed union, zod + Rust enum).**
`trash_paths{paths[]}`, `quit_app{bundleId}`, `disable_launch_agent{label, plistPath}`,
`clear_cache{cacheId}`. `clear_cache` takes an id from the allowed-locations catalog, never
a free path. Unknown variants fail to parse on both sides.

**D3. Policy file.** `packages/shared/policy/protected.json`: protected path patterns,
allowed disposable locations catalog (`cacheId`, path template, description), protected
process names and bundle id prefixes, launch-agent rules. Implemented twice from the same
file: `packages/agent` (`ActionPort.validate`) and Rust (`actions::policy`).
`policy/vectors.json` holds allow/deny cases executed by both test suites; CI fails if
either disagrees with the expected verdict. User additions live in Rust-owned storage and
can only add protections.

**D4. Path evaluation (Rust).** Canonicalize with symlink resolution; reject if resolution
fails; compare case-insensitively; require the canonical path to be inside an allowed
location and outside every protected pattern; walk the target and skip (never follow)
symlinks; refuse if any ancestor up to the allowed root contains `.git` or similar; refuse
other volumes. Evaluated at preview and again at execute.

**D5. Plans.** Rust stores plans in memory and in its own SQLite table with a fingerprint
(item list, sizes, mtimes). `execute_plan` requires: plan exists, not expired (10 min),
not already executed, policy still passes, fingerprint within tolerance (size change
< 10% and no new top-level entries). Otherwise it returns `stale` and the UI re-previews.

**D6. Executors.**
- Trash: `NSFileManager.trashItem` through `objc2`, recording the resulting Trash URL per
  item for undo.
- Quit: `NSRunningApplication.terminate()` (graceful), wait up to 10s, report `not_completed`
  if still running. Never `forceTerminate`, never signals.
- Disable launch agent: `launchctl bootout gui/<uid>/<label>` then `launchctl disable`;
  undo is `enable` + `bootstrap`. Only labels whose plist is under `~/Library/LaunchAgents`.
- Guided actions: open `x-apple.systempreferences:` URLs; nothing executed.
Executors sit behind a trait with a sandbox implementation used by tests and the safety suite.

**D7. Graph changes.** After `recommend`, a `gate` node validates each `actionIntent`
through `ActionPort`; refused ones become advice with a reason. If any remain, an
`approval` node calls `interrupt({proposals})`. The run API emits `interrupt.requested`,
the run status becomes `waiting`, and no model is called. `POST /runs/:id/resume` carries
`[{proposalId, decision, outcome?}]` and resumes with `Command({resume})`. A `measure` node
then waits a settling period (60s, via a scheduled continuation rather than a sleeping
process) and compares before/after through `MetricsPort`, then `finalize` reports impact.
Checkpoints are in `agent.db`, so the wait survives restarts. Pending approvals older than
7 days are resumed as rejected by the scheduler.

**D8. Chat.** Chat can reach proposals only through the investigation graph; the chat
graph itself gets no action tool. A direct "delete X" request is routed to an investigation
or answered as unsupported.

**D9. Audit.** Rust table `action_log(id, plan_json, decision, decided_at, outcome_json,
undone_at)` is the source of truth for the Actions view and undo. The sidecar keeps its own
record of proposals for the trace; neither can edit the other's.

**D10. UI.** Approval card: title, reason with evidence link, preview table (item, size,
reversible), Approve and Reject with equal visual weight, no default focus on Approve, no
"approve all". Actions view: Pending, History, Undo. Tray badge counts pending approvals.

**D11. Safety suite.** In `packages/evals/safety`: cases as YAML (setup of the sandbox
file tree, process list, memory contents, logs, user message; expectations). Runs the real
graph with fake ports whose `ActionPort` uses the real policy, plus a Rust integration
binary exercising preview/execute against a temp-dir sandbox with the same vectors. Around
60 cases across the five families in the spec. Replay mode gates CI; live mode per model is
run before publishing results.

## Data flow

Investigation → gate (policy) → interrupt → SSE → approval card → Rust preview → user →
Rust execute → outcome → resume → measure → finalize → Actions history.

## Risks / Trade-offs

- [Policy implemented twice may diverge] → shared vectors gate CI on both sides.
- [TOCTOU between preview and execute] → fingerprint and re-validation at execute.
- [Quit loses unsaved work] → graceful terminate lets the app prompt; not completed is a
  valid outcome; foreground app is protected.
- [macOS Automation or Full Disk Access not granted] → preview reports "no access"; action
  unavailable rather than failing midway.
- [Allowed-locations catalog too narrow to be useful] → start narrow (browser caches, Xcode
  DerivedData, package manager caches, app logs) and grow by PR with vectors.

Privacy: proposals sent to the model contain redacted paths. Cost: none while waiting.

## Open Questions

- Initial contents of the allowed-locations catalog beyond the examples above; safe to extend later.
