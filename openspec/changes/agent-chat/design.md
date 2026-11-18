# Design

## Context

Depends on `bootstrap-workspace` (sidecar, control channel, ADR 0003 storage driver),
`metrics-collector` (`metrics.db` contract) and `app-shell-dashboard` (shell, charts).
This change owns two cross-change contracts: the ports and the run API / event schema.

## Goals / Non-Goals

**Goals:**
- Graph code that can run entirely against fakes, with a scripted model.
- One event vocabulary that later graphs (investigation, approvals) extend, not replace.
- Redaction as a structural layer, not a per-tool courtesy.

**Non-Goals:**
- Multi-agent orchestration, `Send`, `interrupt()` (introduced in later changes).
- Prompt optimization beyond a solid first version; evals come in `eval-harness`.

## Decisions

**D1. Package layout (hexagonal).**
```
packages/agent/src/
  domain/      types, budgets, redaction rules, chart-spec schema
  ports/       MetricsPort, SystemPort, ActionPort, MemoryPort, ClockPort, ModelPort, RunStorePort
  tools/       one file per tool: zod input/output, description, handler(ports)
  graphs/chat/ state, nodes, graph factory
  prompts/     versioned prompt files
  adapters/    sqlite-metrics, macos-system, sqlite-run-store, langchain-model, fakes/
  server/      hono routes, sse, auth (from bootstrap)
  main.ts      composition root
```
A Biome `noRestrictedImports` rule forbids `node:child_process`, `node:fs` and SQLite
drivers outside `adapters/`. `ModelPort` and `RunStorePort` are added to the port list in
the project context because the model and persistence are also external.

**D2. Chat graph.** A hand-built `StateGraph` (not the prebuilt agent) so the mechanics are
learned and extensible: `prepare` (resolve time context, load thread) → `agent` (model with
tools bound) ⇄ `tools` (executes calls through ports, redacts results) → `finalize`
(restores placeholders, attaches chart specs and evidence refs). State uses the messages
reducer plus `budget`, `evidence[]`, `charts[]`. Conditional edge ends the loop on no tool
calls or exhausted budget.

**D3. Tools.** `resolve_time_range`, `top_consumers`, `process_history`, `system_history`,
`compare_windows`, `login_items`, `disk_usage`, `battery_thermal_history`, `live_state`,
`find_application`, `make_chart`. Each returns `{ok:true,data}|{ok:false,error}`, caps
output at ~2 KB of JSON, and includes `resolvedRange` and `resolution`. Peak detection,
ranking and deltas are computed in the adapter/tool, never by the model.

**D4. Evidence.** Each tool result gets an id (`ev_1`...). The system prompt requires
citing ids for numeric claims as `[ev_3]`; `finalize` converts them to links and flags
numeric tokens with no citation (surfaced as a warning in the trace, measured in evals).

**D5. Redaction layer.** A `Redactor` wraps the tool node output and the system-context
builder: deterministic rules (user name, home path → `~`, host name, emails, IP/MAC,
serials, credential regexes, long high-entropy tokens). Mapping `value ⇄ placeholder`
(`<path_3>`) is stored per thread in `agent.db`. Machine-derived text is wrapped in
delimiters with an instruction that its content is data. The exact payload sent per model
call is stored for the "inspect request" feature.

**D6. Model access.** `ModelPort.get(role)` returns a LangChain chat model. Roles: `fast`,
`reasoning`. Providers via `initChatModel`-style factory: Anthropic, OpenAI,
OpenAI-compatible base URL, Ollama. Retries: 2 with backoff on 429/5xx/network.

**D7. Credentials.** Rust owns the Keychain (`keyring` crate) behind commands
`set_provider_key`, `delete_provider_key`, `provider_key_status` (masked). On sidecar start
and on change, Rust sends `{type:"secrets", providers:{...}}` over stdin. Non-secret
provider settings (model names, base URL, roles) live in `agent.db`.

**D8. Run API (packages/shared, zod).**
- `POST /threads`, `GET /threads`, `PATCH /threads/:id`, `DELETE /threads/:id`
- `POST /threads/:id/runs {input}` → `{runId}`; `409` if a run is active
- `GET /runs/:id/events` (SSE over fetch stream, `Last-Event-ID` replay)
- `POST /runs/:id/cancel`, `GET /runs/:id` (summary, usage, model payloads)
- `GET /usage?from&to`, `POST /providers/test`

Events: `run.started`, `step.started`, `step.finished`, `tool.called`, `tool.result`,
`message.delta`, `message.completed`, `usage`, `run.finished`, `run.failed`,
`run.cancelled`. Events are appended to `agent.db` before being sent, which gives replay.
Reserved for later changes: `interrupt.requested`, `interrupt.resolved`.

**D9. Persistence.** `agent.db`: LangGraph checkpoints (per ADR 0003), `thread`, `run`,
`run_event`, `model_call` (payload, tokens, cost), `redaction_map`, `settings`.

**D10. Budgets.** Defaults: 8 model calls, 12 tool calls, 60k tokens per run; configurable.
Cancellation uses an `AbortSignal` passed through the graph config to model and tools.

**D11. Chat UI.** `features/chat`: thread list, message list (markdown, citation chips,
`<TimeSeriesChart>` from chart specs resolved through Rust queries), composer, trace panel
(steps timeline, tool call cards with input/result JSON, usage). A Zustand store reduces
the event stream into view state; TanStack Query handles thread and run REST data.

## Data flow

UI → `POST runs` → graph → tool → port → adapter → `metrics.db` (read-only) → redactor →
model (provider) → events → `agent.db` → SSE → UI store → Chat and trace panel. Chart specs
travel in events; the UI fetches the series from Rust, not from the model.

## Risks / Trade-offs

- [Models ignore the citation rule] → uncited numbers are flagged, and the rate is an eval
  metric to drive prompt changes.
- [Redaction false negatives] → rule unit tests with a corpus of real-looking strings, plus
  the user-visible "inspect request"; false positives are acceptable.
- [Small local models fail at tool calling] → provider test checks tool-call support and
  warns; documented minimum model recommendations.
- [Event log growth] → `run_event` and `model_call` payloads expire after 30 days.

Privacy: hosted providers receive redacted, bounded tool results and the user's typed text.
Cost: bounded by D10; a typical question is expected to use 3-6 model calls.

## Open Questions

- Default models per provider at release time (set from current provider docs when implementing).
