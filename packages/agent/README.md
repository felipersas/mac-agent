# Agent

The LangGraph agent that runs as the app's sidecar. This file is the map: where each
LangChain and LangGraph concept lives, and how a request flows through them.

## Layout

```
src/
  domain/          Pure logic: no LangChain, no I/O. Budgets, time ranges, redaction,
                   citations, pricing, anomaly detectors, report facts and narrative rules.
  ports/           Interfaces to the outside world (metrics, models, stores, clock, logger).
  adapters/        Implementations of the ports: SQLite, LangChain chat models, macOS,
                   and in-memory fakes for tests and evals.
  tools/           What the model can call. One file per tool under inspection/.
                   Framework-free: a zod input, a description, a handler over ports.
  prompts/         Versioned system prompts, as plain functions returning text.
  llm/             Everything about calling a chat model (the LangChain layer).
  graphs/          The LangGraph graphs and the runtime they share.
  server/          HTTP and SSE (hono), the run manager.
  agent.ts         Wires ports into the run API. Tests pass fakes here.
  main.ts          Composition root: the only file that picks real adapters.
```

Dependencies point one way, and `test/architecture.test.ts` fails if they do not:

```
domain  <-  tools  <-  llm  <-  graphs  <-  server, agent.ts, main.ts
```

## The LangChain layer: `llm/`

| File                   | What it is                                                                                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------- |
| `call-model.ts`        | `callModel`: the one way a chat model is called. Binds tools, streams, returns the message and its token usage. |
| `structured-output.ts` | `structuredOutput`: structured output as a validated tool call, with one correction.                            |
| `run-recorder.ts`      | `RunRecorder`: a LangChain callback handler that stores every call's exact payload and usage.                   |
| `messages.ts`          | Helpers over `BaseMessage`: text of a reply, pending tool calls, dangling-call cleanup.                         |

Nodes never record anything. They call `callModel(model, messages, config)`; passing the
node's `config` through is what carries the abort signal and the callbacks, so recording
and streaming happen without the node knowing.

## The LangGraph layer: `graphs/`

Every graph has the same shape:

```
graphs/<name>/
  state.ts      The StateSchema: channels, defaults and reducers.
  deps.ts       What the graph is built from (models, clock, tools). Fixed per process.
  nodes/        One node per file. A node reads state and returns an update.
  routing.ts    Conditional edges.
  graph.ts      Wiring only: addNode / addEdge / compile, and the graph's stream profile.
```

| Graph            | Shape                                                  | Shows                                                                                              |
| ---------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------- |
| `chat/`          | `prepare -> agent <-> tools -> finalize`               | A hand-built tool loop, checkpointed per thread, with budgets.                                     |
| `investigation/` | `triage -> investigate (xN) -> synthesize -> finalize` | `Send` fan-out, a subgraph as a node, reducer fan-in, structured output, a bounded follow-up loop. |
| `report/`        | `collect -> write -> validate -> render`               | A pipeline with one correction loop: code checks what the model wrote.                             |

`graphs/runtime/` is what they share:

| File            | What it is                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------------ |
| `context.ts`    | `RunContextSchema`: the typed runtime context of a run (run id, redactor, tool context, evidence ids). |
| `run-stream.ts` | `streamRun`: runs a graph and translates its stream into run events.                                   |
| `tool-calls.ts` | `runToolCalls`: executes a reply's tool calls with redaction, evidence ids and budgets.                |
| `events.ts`     | `emit`: writes a domain event to the graph's custom stream.                                            |

### Two kinds of dependency

- **Fixed for the process** (models, clock, tools, limits): closed over when the graph is
  built, through `createXNode(deps)` factories.
- **Different on every run** (run id, the thread's redactor, evidence ids): passed as
  LangGraph runtime context, `graph.stream(input, { context })`, and read in a node with
  `contextOf(config)`.

### How a run becomes events

Nodes do not report progress. `streamRun` asks LangGraph for four stream modes and derives
everything the UI sees from them:

| Stream mode | Becomes                                                                                 |
| ----------- | --------------------------------------------------------------------------------------- |
| `tasks`     | `step.started` / `step.finished`, with the branch of parallel work                      |
| `messages`  | `message.delta`, as the model writes                                                    |
| `custom`    | The domain events nodes write with `emit`: tool calls and results, the plan, the answer |
| `values`    | The final state                                                                         |

`usage` events come from the `RunRecorder` callback. Each graph exports a small
`StreamProfile` (which nodes are steps, which one writes the answer, how a `Send` payload
names its branch), so a new graph is observable by declaring one.

## A chat run, end to end

1. `server/run-manager.ts` builds the run's context and calls `streamRun(chatGraph, ...)`.
2. `prepare` resets per-run state.
3. `agent` calls `callModel` with the tools bound. The `RunRecorder` stores the payload;
   the `messages` stream becomes text deltas.
4. `routing.afterAgent` sends tool calls to `tools`, or goes to `finalize`.
5. `tools` calls `runToolCalls`: arguments are un-redacted, the tool runs against ports,
   the result is redacted, wrapped as data and given an evidence id.
6. Back to `agent`, until the model answers or a budget runs out.
7. `finalize` restores placeholders, links citations and emits the answer.

## Testing

`adapters/fakes/` has a `ScriptedChatModel` (a real `BaseChatModel` that plays back
replies, tool calls and errors) and a synthetic machine history. `test/chat-harness.ts`
runs the real graph on them; `test/run-api.test.ts` adds real HTTP and SSE. Nothing in
the test suite touches the network or the real machine.
