# Roadmap

Each row is one OpenSpec change under `openspec/changes/`. Apply them in order; a change
may only depend on changes above it. Later changes are planned ahead on purpose and are
expected to be revised (via `/opsx:update`) once the earlier ones land.

| #   | Change                       | Delivers                                                                                          | Depends on | LangGraph concepts practiced                           |
| --- | ---------------------------- | ------------------------------------------------------------------------------------------------- | ---------- | ------------------------------------------------------ |
| 1   | `bootstrap-workspace`        | Monorepo, tooling, CI, Tauri shell, sidecar process with authenticated handshake, packaging spike | -          | -                                                      |
| 2   | `metrics-collector`          | Rust collector, `metrics.db` schema, rollups, retention, typed read commands                      | 1          | -                                                      |
| 3   | `app-shell-dashboard`        | Design tokens, sidebar window, menu bar item, Overview and History charts                         | 2          | -                                                      |
| 4   | `agent-chat`                 | Ports, read-only tools, provider config, redaction, run API + SSE, chat UI, trace panel           | 2, 3       | StateGraph, tool calling, streaming, checkpointer      |
| 5   | `eval-harness`               | Synthetic fixtures, scenarios, record/replay, baseline numbers for the single-agent chat          | 4          | Testing graphs, fake models                            |
| 6   | `investigation-reports`      | Parallel investigators, anomaly detection, log analysis, reports with charts, scheduling          | 4, 5       | `Send` fan-out, subgraphs, reducers, structured output |
| 7   | `approved-actions`           | Action intents, dry-run plans, approval, execution in Rust, undo, impact, safety suite            | 6          | `interrupt()`, `Command(resume)`, durable execution    |
| 8   | `baseline-memory`            | Learned "normal" baselines, user feedback memory, never-touch list, memory viewer                 | 6, 7       | Store (long-term memory), namespaces                   |
| 9   | `onboarding-privacy-release` | Permission onboarding, privacy controls, signing/notarization, README + demo                      | all        | -                                                      |

## Milestones

- **M1 (changes 1-3): a useful monitor.** The app records history and shows it. No LLM yet.
- **M2 (changes 4-5): an agent you can measure.** Chat answers "why was my Mac slow?" and
  there is a baseline score to beat.
- **M3 (changes 6-7): the real product.** Investigations, reports, approved actions.
- **M4 (changes 8-9): portfolio-ready.** It learns, it is installable, results are published.

## Cross-change contracts (do not break without updating every dependent change)

- **Sidecar endpoint handshake and auth** - owned by `bootstrap-workspace` (`sidecar-lifecycle`).
- **`metrics.db` schema and read commands** - owned by `metrics-collector`.
- **Run API and SSE event types** - owned by `agent-chat` (`agent-runtime`), defined once in
  `packages/shared`.
- **Ports (`MetricsPort`, `SystemPort`, `ActionPort`, `MemoryPort`, `ClockPort`)** - owned by
  `agent-chat`; evals and every later change reuse them.
- **Protected-resource policy file + test vectors** - owned by `approved-actions`.
