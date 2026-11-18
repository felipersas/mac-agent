# Proposal

## Why

Until now the app works for its developer. To be a portfolio piece someone else can
install, trust and evaluate in five minutes, it needs a first-run experience that explains
permissions, clear privacy controls, a signed installable build, and a README that leads
with a demo and measured results.

## What Changes

- Add first-run onboarding: what the app does, what it records, optional macOS permissions
  (Full Disk Access, Automation, Notifications) each with its purpose and a way to skip,
  model setup, and launch-at-login choice.
- Add a permissions status screen with re-check and deep links to System Settings.
- Add a privacy center: what is stored, what was sent to models and when, optional tracing
  to an external service (off by default), delete-everything, and a local-only mode switch.
- Add a demo mode that loads a synthetic history so the app can be explored without waiting
  for data or granting permissions.
- Add launch at login and an "about / diagnostics" screen with log export.
- Produce a signed and notarized `.dmg` through a release workflow, with an update check.
- Write the README (demo, results tables, architecture, comparison with Mastra), the demo
  video script, and choose the final product name and icon.

User-visible outcome: a new user downloads the app, understands what it will access, is
productive within minutes, and can verify what leaves their machine.

Out of scope: Mac App Store distribution, automatic silent updates, telemetry of any kind,
localization, Windows and Linux.

Safety note: no new write actions. Launch at login registers the app's own login item
only. The delete-everything control removes only the app's own data.

## Capabilities

### New Capabilities
- `onboarding`: first-run flow, permission requests and their degraded modes, demo mode.
- `privacy-controls`: visibility and control over stored data and data sent off the machine.
- `app-distribution`: how the app is packaged, verified, installed and updated.

### Modified Capabilities

None.

## Impact

- `apps/desktop`: onboarding feature, permissions module in Rust, privacy center, settings.
- `packages/agent`: opt-in tracing wiring, local-only switch, sent-data ledger queries.
- `packages/evals`: generator reused for demo mode.
- CI: release workflow with signing and notarization secrets.
- Requires an Apple Developer ID (paid) for signing and notarization.
- Repository: README, docs, license, final rename of the project.
