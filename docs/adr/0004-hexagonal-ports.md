# ADR 0004: ports and adapters in the agent

Status: accepted (2026-11-18)

## Context

The agent reads a SQLite file written by another process, runs system commands, calls
model providers and persists its own state. Tested directly, each of those needs the real
machine, the network or a paid API. Later changes (evals, investigations, approved
actions, memory) reuse the same capabilities.

## Decision

Graphs and tools depend only on interfaces in `src/ports`. `src/adapters` implements them
for the real machine; `src/adapters/fakes` implements them in memory. `main.ts` is the only
file that chooses real adapters; `agent.ts` wires whatever it is given. A lint rule keeps
file system, process and database imports inside `adapters/`.

The model is a port too: `ModelPort` returns a LangChain `BaseChatModel`, and the scripted
fake is a real `BaseChatModel` subclass, so graph code is identical in tests and production.

`MetricsPort` has a contract suite that both its fake and its SQLite adapter pass, the
adapter against a fixture database generated from the same synthetic history.

## Consequences

- The whole agent, HTTP and SSE included, runs offline in tests with a scripted model.
- A synthetic history is described once and feeds unit tests, the adapter contract and
  (next) the eval harness.
- `sqlite-metrics` re-implements the Rust query layer's rules (resolution by range and
  age, the `other` row). They can drift; the contract suite and `docs/metrics-schema.md`
  are the guard, and the adapter refuses an unknown `schema_version`.
- The run store has no separate in-memory fake: the SQLite adapter on `:memory:` is fast
  and avoids a second implementation to keep honest.
- Rejected: mocking modules per test (couples tests to import paths, no shared contract).
