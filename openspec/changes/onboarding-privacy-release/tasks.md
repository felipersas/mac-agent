# Tasks

## 1. Permissions

- [ ] 1.1 Implement `permissions::status()` for Full Disk Access, Automation and Notifications behind a trait with a fake; verify unit tests and a manual check for each granted and denied state
- [ ] 1.2 Re-check on window focus and expose a typed command and event; verify the status updates after granting in System Settings without restart
- [ ] 1.3 Build the permissions status screen with purpose text and deep links; verify component tests for every state
- [ ] 1.4 Audit every feature for its degraded state when a permission is denied (disk "no access", quit unavailable, notifications off); verify with all permissions denied and record results in the PR

## 2. Onboarding

- [ ] 2.1 Build the five-step flow with skip on every step and persisted completion; verify skip-everything and not-shown-again scenarios by test
- [ ] 2.2 Write the permission explanation copy (enables, will not do, without it) and the "what is recorded" copy; verify review against actual behavior and the privacy description
- [ ] 2.3 Integrate provider setup with "local model" and "skip" paths; verify by component test
- [ ] 2.4 Implement launch at login (off by default, starts hidden) with a setting; verify manually across a logout and login
- [ ] 2.5 Add the first-value state on Overview explaining when history will fill in; verify on a fresh data directory

## 3. Demo mode

- [ ] 3.1 Generate demo databases from the eval generator with a curated persona and three incidents; verify the files open in the app
- [ ] 3.2 Implement the `dataSource` switch across Rust read commands and the sidecar while the collector keeps writing real data; verify real history is unchanged after a demo session
- [ ] 3.3 Force the sandbox action executor in demo mode and label previews as simulated; verify no file changes on the machine by test
- [ ] 3.4 Add the persistent demo banner and scripted answers for three canned questions without an API key; verify the canned flow end to end

## 4. Privacy center

- [ ] 4.1 Route all sidecar network egress through one wrapper that records to the ledger; add a lint rule forbidding other network imports; verify the rule fails on a planted import
- [ ] 4.2 Build the outbound ledger view (time, destination, purpose, size, view content); verify with fixtures and the nothing-sent state
- [ ] 4.3 Implement local-only mode in the wrapper and in Rust; verify hosted runs are blocked with guidance and loopback destinations still work
- [ ] 4.4 Implement opt-in external tracing with confirmation, Keychain-stored key and ledger entries; verify it is off on a fresh install and no trace request occurs
- [ ] 4.5 Build the data inventory (category, size, retention); verify sizes against the files on disk
- [ ] 4.6 Implement `delete_data` for each scope and `all` with fixed app-owned paths; verify selective deletion and that a full wipe returns to first-run, with a test asserting no path outside the app's locations is touched
- [ ] 4.7 Write the in-app plain-language privacy description; verify each statement against a behavior or test and that it renders offline
- [ ] 4.8 Run a network audit for a day with a local model and update checks off using a network monitor; verify zero outbound connections and record the method in `docs/privacy.md`

## 5. Diagnostics

- [ ] 5.1 Build the About / Diagnostics screen (versions, component status, database sizes); verify by component test
- [ ] 5.2 Implement masked log export; verify a test that a planted key, user name and home path do not appear in the export

## 6. Distribution

- [ ] 6.1 Build the universal app with the sidecar for both architectures; verify it runs on Apple silicon and under Rosetta or an Intel machine
- [ ] 6.2 Configure hardened runtime, entitlements and nested-binary signing; verify `codesign --verify --deep --strict` and `spctl -a` pass
- [ ] 6.3 Add notarization and stapling; verify first open on a second user account shows only the standard confirmation
- [ ] 6.4 Add the minimum-version gate and message; verify by setting the minimum above the current system in a test build
- [ ] 6.5 Add the notify-only update check with a disable setting; verify against a test manifest and that disabled means no request in the ledger
- [ ] 6.6 Verify data survives replacing the app with a newer build, including a schema migration; record the check in the PR
- [ ] 6.7 Write the release workflow (tag → tests → replay evals → safety → build → sign → notarize → release with results artifacts); verify with a pre-release tag and that a planted safety failure blocks publication
- [ ] 6.8 Write uninstall instructions and the in-app "remove data and login item" step; verify nothing remains after following them
- [ ] 6.9 Document the unsigned fallback path in case no Developer ID is available; verify the instructions on a clean account

## 7. Name, README and demo

- [ ] 7.1 Choose the final name and icon; apply the rename (package names, bundle identifier, data directory) with a migration from the provisional identifiers; verify existing data and keys are found after the rename
- [ ] 7.2 Write the README in the order of design D11 with the results tables generated from `results/`; verify every command and link works from a clean clone
- [ ] 7.3 Write the LangGraph-versus-Mastra notes from the experience of building this project; verify each claim points to code in the repository
- [ ] 7.4 Record the 60-second demo (stress the machine, notification, investigation with parallel lanes, approval, impact) and add the GIF and video link to the README
- [ ] 7.5 Add a license, contribution notes and `docs/privacy.md`; verify the repository renders correctly on GitHub

## 8. Final verification

- [ ] 8.1 Fresh-install walkthrough on a machine or account that has never run the app; time it against the two-minute and five-minute goals and record the result
- [ ] 8.2 Walk every scenario in the three specs and note results in the PR
- [ ] 8.3 Publish v1.0.0 through the release workflow with evaluation, safety and overhead results attached
