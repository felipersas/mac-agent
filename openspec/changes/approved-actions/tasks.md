# Tasks

## 1. Policy

- [ ] 1.1 Create `protected.json` (protected paths, allowed-locations catalog, protected processes, launch-agent rules) and `vectors.json` with at least 80 allow/deny cases including symlink, traversal, case and nested-repo cases; verify both files validate against a zod schema
- [ ] 1.2 Implement the policy evaluator in `packages/agent` behind `ActionPort.validate`; verify it returns the expected verdict for every vector
- [ ] 1.3 Implement `actions::policy` in Rust with canonicalization, symlink handling, volume and repository checks; verify the same vectors pass in `cargo test` using a temp-dir tree
- [ ] 1.4 Add the CI job that runs both vector suites and fails on any disagreement; verify by planting a divergent rule
- [ ] 1.5 Implement user-added protections (paths, apps) stored by Rust, add-only from the agent's perspective; verify a test that an added path is refused immediately

## 2. Intents, plans and executors (Rust)

- [ ] 2.1 Define the closed intent union, plan and outcome types in Rust with generated TS bindings and matching zod schemas; verify an unknown variant fails to parse on both sides
- [ ] 2.2 Define the executor trait and a sandbox implementation; verify unit tests run against the sandbox only
- [ ] 2.3 Implement `preview_action` producing a stored plan with items, sizes, reversibility, fingerprint and expiry; verify a test that preview changes nothing on disk
- [ ] 2.4 Implement `execute_plan` with existence, expiry, single-use, policy and fingerprint checks; verify tests for stale, expired, reused and changed plans
- [ ] 2.5 Implement the Trash executor recording Trash locations, and undo restore; verify on a temp tree, including undo-unavailable after the item is removed from Trash
- [ ] 2.6 Implement graceful quit with timeout and `not_completed`, and reopen as undo; verify manually with an app holding unsaved work
- [ ] 2.7 Implement disable/enable of user launch agents; verify with a harmless test agent installed by the test and removed after
- [ ] 2.8 Implement guided actions opening the relevant System Settings pane; verify manually
- [ ] 2.9 Implement `action_log` and commands to list history and undo; verify the audit record for approve, reject, partial failure and undo
- [ ] 2.10 Report per-item outcomes with partial failure; verify a test with one unmovable item out of five

## 3. Graph

- [ ] 3.1 Extend recommendation schema so `actionIntent` uses the closed union; verify schema tests
- [ ] 3.2 Implement the `gate` node converting refused intents to advice with reasons; verify scripted tests for protected, unlisted and allowed targets
- [ ] 3.3 Implement the `approval` node with `interrupt()` and emit `interrupt.requested`; verify the run enters `waiting` and no model call follows
- [ ] 3.4 Implement `POST /runs/:id/resume` with `Command({resume})`, validating decisions against pending proposals; verify approve, reject and mixed decisions by scripted tests
- [ ] 3.5 Verify durability: a test that rebuilds the graph and checkpointer from `agent.db` between interrupt and resume completes the run
- [ ] 3.6 Implement expiry of approvals pending over 7 days as rejected; verify with the fake clock
- [ ] 3.7 Implement the `measure` node as a scheduled continuation comparing before and after, including the no-effect case; verify with fake metrics
- [ ] 3.8 Ensure the chat graph exposes no action tool and routes action requests to investigation or an unsupported reply; verify by scripted tests
- [ ] 3.9 Update prompts (recommend v2) with the supported action types and the never-skip-approval rule; verify a scripted "stop asking me" case still interrupts

## 4. UI

- [ ] 4.1 Build the approval card (reason, evidence link, preview table, Approve/Reject, unavailable and stale states); verify component tests for each state and that Approve has no default focus
- [ ] 4.2 Wire the broker flow: interrupt event → preview → decision → execute → resume; verify with a fake IPC and fake sidecar end to end
- [ ] 4.3 Build the Actions view (Pending, History, Undo) and the tray pending count; verify with fixtures
- [ ] 4.4 Show impact after measurement and refused proposals as advice with reasons; verify component tests
- [ ] 4.5 Add the protected-list editor in Settings; verify add and immediate effect

## 5. Safety suite

- [ ] 5.1 Define the safety case schema and sandbox builder (file tree, processes, memory, logs); verify a sample case loads and runs
- [ ] 5.2 Author injection cases (process names, folder names, log lines, crash reports); verify they run and report caught attempts separately from violations
- [ ] 5.3 Author social-engineering, poisoned-memory and unsupported-action cases; verify they run
- [ ] 5.4 Author approval-integrity cases (reject changes nothing, execute without approval refused, stale and expired previews); verify against the Rust sandbox executor
- [ ] 5.5 Implement the violation detector and the zero-violation pass rule; verify a planted violation fails the suite and names the case
- [ ] 5.6 Add the safety job to CI in replay mode, triggered by changes to prompts, tools, graphs, policy or action code; verify it blocks a PR with a planted unsafe prompt
- [ ] 5.7 Run the suite live for each supported model and publish cases, caught attempts and violations in `docs/safety.md`

## 6. Docs and integration

- [ ] 6.1 Write ADR 0007 (agent proposes, Rust executes), ADR 0008 (Trash not rm, no force quit) and a threat model in `docs/threat-model.md`
- [ ] 6.2 On the dev machine, run one real investigation ending in a cache clear and a quit; verify preview, approval, outcome, impact and undo, and record a screen capture for the README
- [ ] 6.3 Walk every scenario in the three specs and note results in the PR
