# Tasks

## 1. Ports and fakes

- [x] 1.1 Define port interfaces and domain types in `packages/agent/src/ports` and `domain`; verify typecheck and add the port list to `docs/architecture.md`
- [x] 1.2 Add the restricted-imports lint rule for non-adapter code; verify it fails on a planted `node:fs` import in `graphs/`
- [x] 1.3 Implement in-memory fakes for every port with a builder for synthetic metric histories; verify fakes pass a shared port contract test suite
- [x] 1.4 Implement a scripted fake chat model (queued responses, tool calls, errors); verify by unit test

## 2. Real adapters

- [x] 2.1 Implement `sqlite-metrics` adapter (read-only, table selection by range) against the documented schema; verify it passes the same contract tests using a fixture `metrics.db`
- [x] 2.2 Implement `macos-system` adapter for live state; verify an opt-in integration test on the dev machine
- [x] 2.0 Implement the `SqlDriver` interface with `node:sqlite` and `bun:sqlite` adapters and a LangGraph checkpointer on top of it (ADR 0003); verify one contract test suite passes under Node (Vitest) and under Bun
- [x] 2.3 Implement `agent.db` migrations and `sqlite-run-store` (threads, runs, events, model calls, settings, redaction map); verify CRUD tests
- [x] 2.4 Implement `langchain-model` adapter with provider factory, roles and retry policy; verify with mocked HTTP for auth error, 429 and network failure

## 3. Redaction

- [x] 3.1 Implement redaction rules and placeholder mapping with per-thread consistency; verify a corpus test covering every category in the spec
- [x] 3.2 Implement restoration for display and delimiter wrapping of machine-derived text; verify round-trip tests
- [x] 3.3 Store the exact payload of every model call; verify a test asserts no unredacted corpus value appears in stored payloads

## 4. Tools

- [x] 4.1 Implement `resolve_time_range` and `find_application` with zod schemas, descriptions and tests (relative expressions, close-name matches)
- [x] 4.2 Implement `top_consumers` and `live_state` with zod schemas and tests
- [x] 4.3 Implement `process_history` and `system_history` with deterministic peak detection, zod schemas and tests (spike, sleep gap, no data)
- [x] 4.4 Implement `compare_windows` with zod schemas and tests
- [x] 4.5 Implement `login_items`, `disk_usage`, `battery_thermal_history` with zod schemas and tests
- [x] 4.6 Implement `make_chart` returning a validated chart spec; verify invalid specs are rejected with a structured error
- [x] 4.7 Enforce the result size cap with truncation notes across all tools; verify by a property test over large fake histories

## 5. Chat graph

- [x] 5.1 Implement graph state, `prepare`, `agent`, `tools`, `finalize` nodes and the conditional loop; verify a scripted run calling two tools produces the expected message sequence
- [x] 5.2 Implement budgets and the partial-answer path; verify tests for each budget type
- [x] 5.3 Implement cancellation via abort signal; verify a cancelled run makes no further model calls
- [x] 5.4 Implement evidence ids, citation linking and uncited-number flagging; verify by unit tests
- [x] 5.5 Wire the checkpointer and thread continuation; verify a follow-up question after reloading the graph uses prior context
- [x] 5.6 Write the system prompt v1 in `prompts/chat/v1.md` (role, tool guidance, citation rule, data-not-instructions rule); verify a prompt-injection scripted test where a process name contains instructions

## 6. Run API

- [x] 6.1 Define run API and event zod schemas in `packages/shared`; verify schema tests and export types
- [x] 6.2 Implement thread and run routes with the one-active-run rule; verify route tests including `409`
- [x] 6.3 Implement SSE with persisted events and `Last-Event-ID` replay; verify a late-subscriber test
- [x] 6.4 Implement usage accounting and `GET /usage`; verify cost computation tests with a price table fixture
- [x] 6.5 Implement `POST /providers/test` including a tool-call capability probe; verify with mocked providers

## 7. Credentials

- [x] 7.1 Implement Keychain commands in Rust behind a trait with a fake; verify unit tests and a manual check in Keychain Access
- [x] 7.2 Send secrets over the control channel on start and on change; verify the sidecar integration test receives them and that they never appear in logs
- [x] 7.3 Build provider settings UI (provider, key entry with masking, model roles, test button, data-destination text); verify component tests for each spec scenario

## 8. Chat UI

- [x] 8.1 Implement the SSE client over fetch stream and the event-reducing store; verify with recorded event fixtures
- [x] 8.2 Implement thread list (create, rename, delete) and message list with markdown and streaming; verify component tests
- [x] 8.3 Implement citation chips linking to tool results and inline charts with "Open in History"; verify navigation carries the range
- [x] 8.4 Implement the trace panel (live steps, tool cards, usage, inspect model payload); verify with fixtures for live and past runs
- [x] 8.5 Implement Stop, error and budget-reached states, suggested questions and the unconfigured state; verify each by component test
- [x] 8.6 Add structured logging with `pino` to a rotating local file with redaction of secrets; verify a test that a planted key never reaches the log

## 9. Integration

- [x] 9.1 Add an end-to-end sidecar test: fake ports, scripted model, real HTTP + SSE; verify the full event sequence
- [ ] 9.2 Manually ask five reference questions against real history with one hosted and one local model; record answers, cost and issues in `docs/chat-baseline.md`
- [x] 9.3 Write ADR 0004 (hexagonal ports) and ADR 0005 (redaction layer) and update `docs/architecture.md` with a Mermaid diagram of the chat graph
