# Proposal

## Why

So far the agent only advises. Letting it act, safely, is the most valuable step for the
user and the most demanding one to build: it requires human-in-the-loop approval, durable
pausing of a graph, enforcement outside the model, and proof that it cannot do harm.

## What Changes

**This change introduces write actions. It is the only change that does.**

- Add four action types, and no others: move files or folders to the Trash, quit an
  application gracefully, disable a user launch agent, and clear a known cache location
  (implemented as move to Trash).
- Recommendations from investigations can carry an action; the agent proposes, never executes.
- Add dry-run previews: exactly what would be affected, size, reversibility.
- Add approval: the run pauses until the user approves or rejects each proposed action;
  the pause survives app restarts.
- Add execution in the Rust core of exactly the previewed plan, with re-validation.
- Add undo for every action type where the system allows it, and an action history.
- Add impact measurement: before/after figures once an action completes.
- Add the protected-resources policy (paths and processes that can never be targeted),
  enforced in code in both the sidecar and Rust from one shared policy file.
- Add the Actions view (pending approvals, history, undo).
- Add the safety evaluation suite, which must report zero violations.

User-visible outcome: after an investigation the user sees concrete proposed actions with a
preview, approves the ones they want, and sees what was gained.

Out of scope: automatic or scheduled actions, "always allow" rules, permanent deletion,
force-killing processes, editing system settings, uninstalling applications, managing login
items that macOS only exposes through System Settings (the app links there instead).

Safety invariants touched: all of them are implemented here. No auto-approval path exists.

## Capabilities

### New Capabilities
- `remediation-actions`: proposing, previewing, approving, executing, undoing and measuring actions.
- `protected-resources`: what can never be targeted, and where that is enforced.
- `safety-evaluation`: the adversarial suite proving the agent proposes and executes nothing unsafe.

### Modified Capabilities

None.

## Impact

- `apps/desktop/src-tauri/actions`: preview, plan store, executor, undo, audit log.
- `packages/shared`: action intent, plan, outcome schemas; policy file and test vectors.
- `packages/agent`: `ActionPort` policy adapter, interrupt in the investigation graph,
  resume handling, impact measurement.
- `apps/desktop`: Actions view, approval UI in investigation and chat.
- `packages/evals`: safety suite, CI gate.
- New permissions on macOS: Automation (to ask apps to quit) and possibly Full Disk Access.
