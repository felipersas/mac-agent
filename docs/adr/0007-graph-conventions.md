# ADR 0007: how graphs are written

Status: accepted (2026-11-18). Supersedes the event plumbing described in ADR 0004's era
of the code; the ports decision stands.

## Context

The first versions of the chat and investigation graphs worked but were hard to learn
from: each lived in one file of 300 to 500 lines, nodes emitted run events through a
callback smuggled in `config.configurable`, model calls were recorded by code duplicated
in three places, and the report pipeline called a model from `domain/`.

## Decision

1. **One shape for every graph**: `state.ts`, `deps.ts`, `nodes/` (one node per file),
   `routing.ts`, `graph.ts` (wiring only).
2. **State is a `StateSchema`** with zod fields; channels written by parallel branches use
   `ReducedValue`. Nodes are typed with `GraphNode`, routers with `ConditionalEdgeRouter`.
3. **Per-run dependencies are LangGraph runtime context** (`RunContextSchema`), not values
   cast out of `configurable`. Process-wide dependencies are closed over by node factories.
4. **Nodes do not report progress.** `streamRun` derives run events from the graph's own
   stream (`tasks`, `messages`, `custom`, `values`). Nodes only write the domain events
   that have no other source, through `config.writer`.
5. **Model calls go through `llm/callModel`**, and are recorded by a LangChain callback
   handler (`RunRecorder`), not by the nodes.
6. **A parallel branch is a subgraph added as a node** and started with `Send`. Its
   results reach the parent through shared reducer channels. A branch catches its own
   provider failures and reports them as state, so one branch cannot fail the run.
7. **Structured output is a validated tool call** (`llm/structuredOutput`), because
   forcing a tool with `tool_choice` is rejected by current Anthropic models.
8. **Tools stay framework-free** (zod input, handler over ports) and are handed to
   LangChain as `{ name, description, schema }`, which it converts per provider.
9. **Layering is tested**: `test/architecture.test.ts` fails on a forbidden import.

## Consequences

- A node is a few dozen lines that read state and return an update; it can be read and
  tested alone.
- Adding a graph means writing its nodes and a `StreamProfile`; steps, deltas, usage,
  payload recording and branch lanes come for free.
- Events now depend on LangGraph's stream format. `run-stream.ts` is the only file that
  knows it.
- Custom events written inside a graph are dropped when it is invoked without streaming
  (the report graph relies on this: it has none).
