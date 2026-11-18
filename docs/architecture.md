# Architecture

Three processes, one direction of trust:

```mermaid
flowchart LR
  UI[React UI<br/>webview] -- typed commands --> Core[Rust core<br/>collector, Keychain, tray]
  UI -- HTTP + SSE, bearer token --> Agent[Agent sidecar<br/>TypeScript, LangGraph]
  Core -- stdin: init, secrets --> Agent
  Core -- writes --> M[(metrics.db)]
  Agent -- reads only --> M
  Agent -- owns --> A[(agent.db)]
  Agent -- redacted requests --> LLM[Model provider<br/>or local Ollama]
```

- The **Rust core** is the only writer of `metrics.db` and the only holder of the Keychain.
- The **sidecar** can read recorded history and talk to a model. It cannot write to the
  machine: no port it is given can.
- The **UI** never talks to a model. It gets charts' data from the Rust core, not from the
  agent, so numbers on screen are always recorded data.

## Agent package (`packages/agent`)

Hexagonal: graphs and tools depend on ports; adapters implement them (ADR 0004). The
LangChain and LangGraph code follows one set of conventions (ADR 0007); the package's own
`README.md` is the guided tour.

```
src/
  domain/      pure logic: budgets, time ranges, redaction, citations, detectors, report rules
  ports/       the interfaces below
  adapters/    sqlite-*, langchain-model, macos-system, file-logger, sql/, fakes/
  tools/       framework-free tools, one file per tool under inspection/
  prompts/     versioned system prompts
  llm/         calling a chat model: callModel, structuredOutput, RunRecorder
  graphs/      chat/, investigation/, report/ and the runtime/ they share
  server/      hono routes, run manager, SSE, auth
  agent.ts     wires ports into the run API (used by main.ts and by tests)
  main.ts      composition root: the only file that picks real adapters
```

Dependencies point one way (`domain <- tools <- llm <- graphs <- server`), and
`test/architecture.test.ts` fails when an import breaks that. A lint rule also forbids
`node:fs`, `node:child_process` and the SQLite drivers outside `adapters/` and `main.ts`.

### Ports

| Port           | What it gives the agent                                   | Real adapter       | Fake                                      |
| -------------- | --------------------------------------------------------- | ------------------ | ----------------------------------------- |
| `MetricsPort`  | Recorded history: series, rankings, snapshots (read-only) | `sqlite-metrics`   | `fakes/fake-metrics` over a built history |
| `SystemPort`   | Machine identity, for redaction                           | `macos-system`     | `fakes/fake-ports`                        |
| `ClockPort`    | Now and the user's time zone                              | `system-clock`     | `fakes/fake-ports`                        |
| `ModelPort`    | A LangChain chat model per role (`fast`, `reasoning`)     | `langchain-model`  | `fakes/scripted-model`                    |
| `RunStorePort` | Threads, runs, events, model calls, settings (`agent.db`) | `sqlite-run-store` | the same adapter on `:memory:`            |
| `LoggerPort`   | Local structured diagnostics                              | `file-logger`      | `silentLogger`                            |

`ActionPort` (approved-actions) and `MemoryPort` (baseline-memory) are added by the changes
that introduce them. `MetricsPort` has one contract suite (`test/metrics-contract.test.ts`)
that the fake and the SQLite adapter both pass, the latter against a fixture `metrics.db`
built from the same synthetic history.

### Chat graph

```mermaid
stateDiagram-v2
  [*] --> prepare
  prepare --> agent
  agent --> tools: tool calls
  tools --> agent
  agent --> finalize: no tool calls, or a budget ran out
  finalize --> [*]
```

| Node       | Does                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------ |
| `prepare`  | Resets per-run state; drops tool calls a cancelled or failed run left without results.     |
| `agent`    | Calls the model with the tools bound, streaming text; records the exact payload and usage. |
| `tools`    | Runs each call through the ports, redacts the result, wraps it as data, assigns `ev_N`.    |
| `finalize` | Restores placeholders, links citations, flags uncited figures, attaches chart specs.       |

State (`graphs/chat/state.ts`): `messages` plus `used` (budget), `stop`, `charts`,
`answer`, `evidenceCount`. Budgets (8 model calls, 12 tool calls, 60k tokens) end the loop with a
partial answer. Cancellation is an `AbortSignal` in the graph config. Persistence is our
own `BaseCheckpointSaver` on `SqlDriver` (ADR 0003).

### Run lifecycle

`POST /threads/:id/runs` starts a run (409 if one is active). Every event is appended to
`agent.db` before it is delivered, so `GET /runs/:id/events` (SSE) replays for a late or
reconnecting subscriber (`Last-Event-ID`). A run always ends with exactly one of
`run.finished`, `run.failed`, `run.cancelled`. The vocabulary lives in
`packages/shared/src/run-api.ts`; later graphs add event types to it.

### Redaction

Every tool result crosses the thread's `Redactor` on its way into a `ToolMessage`
(ADR 0005). The model sees `/Users/<user_1>/...`, `--token=<secret_1>`; the user sees real
values. The payload of every model call is stored as sent and shown under "Inspect what
was sent".

### Investigation graph

A second graph, run when the user asks to investigate (run mode `investigate`). It shares
tools, redaction and the event vocabulary with chat; events carry a `branch` so the trace
shows one lane per parallel branch.

```mermaid
stateDiagram-v2
  [*] --> triage
  triage --> investigate: Send, one per aspect
  investigate --> synthesize: all branches done
  synthesize --> investigate: one follow-up at most
  synthesize --> finalize
  finalize --> [*]
```

| Node          | Does                                                                                                                                                                                                        |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `triage`      | Reasoning model, structured output: the focus and one to three aspects with a brief each. Receives the anomalies the detectors already found.                                                               |
| `investigate` | One parallel branch per aspect. Invokes the worker subgraph (`think` and `act` in a loop, then `report`) on the fast model with that aspect's tools. A failure is recorded in `aspectStatus`, never thrown. |
| `synthesize`  | Reasoning model, structured output: cause or an explicit no-cause, confidence, what was ruled out, unknowns, advice, and an optional follow-up. Skipped without a model call when there are no findings.    |
| `finalize`    | Restores placeholders and emits the investigation and the answer.                                                                                                                                           |

Reducers do the fan-in: `findings` appends and deduplicates, `aspectStatus` merges, `used`
sums. Structured output is a tool the model is asked to call, validated with zod, with one
correction; forcing it through `tool_choice` is rejected by current models.

### Anomalies and reports

Neither is an agent loop (ADR 0006). Detectors (`domain/anomalies`) are pure functions run
once a minute over `MetricsPort`; anomalies live in `agent.db` with open, update, close and
reopen logic. A report (`domain/reports`) is a pipeline: `collectFacts` (code), a narrative
in which every figure is a `{{fact:id}}` placeholder (model, or a template without one),
validation and substitution (code).
