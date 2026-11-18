# Proposal

## Why

The app shows history but cannot explain it. This change introduces the agent: a
conversational assistant that answers questions such as "why was my Mac slow yesterday at
3pm?" by querying recorded metrics through tools. It also lays the hexagonal foundation
(ports, fakes, run API, event stream) that every later agent feature reuses.

## What Changes

- Define the agent ports (`MetricsPort`, `SystemPort`, `ActionPort`, `MemoryPort`,
  `ClockPort`) with real adapters and in-memory fakes.
- Add read-only inspection tools over recorded metrics and live system state.
- Add a single-agent chat graph (LangGraph) with persistent threads and per-run budgets.
- Add the run API and the typed event stream (SSE) consumed by the UI.
- Add LLM provider configuration: bring-your-own-key for hosted providers, optional local
  mode, keys stored in the Keychain and delivered to the sidecar over the control channel.
- Add redaction of personal identifiers before anything is sent to a model.
- Add local accounting of tokens and estimated cost per run.
- Build the Chat view with streaming answers, inline charts, and the agent trace panel.

User-visible outcome: the user configures a model, asks a question in Chat, watches the
agent work in the trace panel, and gets an answer grounded in their own history, with
charts.

Out of scope: parallel investigators, anomaly detection, scheduled reports, log analysis,
long-term memory, and any write action. `ActionPort` is defined but has no executing
adapter in this change.

Safety note: this change sends data to an LLM for the first time. It introduces the
redaction requirement and the rule that only bounded, aggregated tool results reach the
model. No write actions are added.

## Capabilities

### New Capabilities
- `agent-runtime`: starting, streaming, cancelling and persisting agent runs; budgets;
  usage accounting.
- `system-inspection-tools`: the read-only tools the agent can call and their guarantees.
- `llm-provider-config`: choosing providers and models and handling credentials.
- `data-redaction`: what is removed or masked before data reaches a model.
- `agent-chat`: the conversational experience and the agent trace panel.

### Modified Capabilities

None.

## Impact

- `packages/agent`: ports, adapters, tools, graph, server routes, prompts.
- `packages/shared`: run API and event schemas (cross-change contract).
- `apps/desktop`: Keychain commands, control-channel secret delivery, Chat feature.
- New dependencies: `@langchain/langgraph`, `@langchain/core`, provider packages
  (Anthropic, OpenAI, Ollama), SQLite checkpointer or the adapter chosen in ADR 0003,
  `pino`, a Keychain crate, a markdown renderer.
- Privacy: redacted, bounded summaries leave the machine when a hosted provider is used;
  nothing leaves in local mode.
- Cost: every run consumes tokens paid by the user; budgets cap it.
