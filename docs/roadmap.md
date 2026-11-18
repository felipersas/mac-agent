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

## Handoff notes

### From `metrics-collector` (for changes 3, 4 and 9)

- **Resolution is age-aware, not only range-aware.** Raw samples exist for 48h, so a short
  window in the past must read the 1-minute or 1-hour table. The sidecar's `MetricsPort`
  adapter must apply the same rule as the Rust query layer (see `docs/metrics-schema.md`).
- **The `other` row** (`name = 'other'`, empty `exe_path`) counts toward totals and must be
  excluded from rankings.
- **Rollups lag** by up to one minute (1m) or one hour (1h); live views should read raw.
- **Per-app maxima from rollups are upper bounds** (sum of per-process maxima).
- **Energy impact is sampled every 60s** and held between refreshes; `threads` is always
  NULL on macOS.
- **Disk scan skips consent-gated folders** (Desktop, Documents, Downloads, Pictures,
  Music, Movies, cloud storage, other apps' containers, Mail, Messages). They are stored
  as "no access". Change 9 lifts this per folder after the user grants permission.
- **The disk scan now completes in ~20s** once consent-gated folders are skipped; the
  budget was raised to 5 min.
- **7-day top consumers by app group takes ~160 ms** on seeded data; add a per-app rollup
  if the dashboard polls it.

### From `agent-chat` (for changes 5, 6, 7, 8 and 9)

- **Tests and evals share one scenario format.** `adapters/fakes/history.ts` builds a
  synthetic history that feeds the in-memory `MetricsPort` and, through
  `fakes/fixture-db.ts`, a real-schema `metrics.db`. `test/chat-harness.ts` runs the graph
  on it with a scripted model. The eval harness should start from these.
- **Evidence ids count across a thread** (`ev_1`, `ev_2`, ...), not per run, so a
  follow-up cannot confuse an old result with a new one.
- **`uncitedNumbers` is a heuristic** (a number with a unit in a sentence without a
  citation). It is meant as an eval metric and a trace warning, not a gate.
- **Tools live in one file** (`tools/index.ts`) rather than one file per tool; split it
  when investigation tools are added.
- **`SystemPort` only exposes the machine identity.** Live state comes from the newest
  sample in `metrics.db` (at most 10s old), not from a second sampling path.
- **Prompts are `.ts` modules** (`prompts/chat/v1.ts`), not `.md` files, because the
  Bun-compiled sidecar cannot read files next to itself.
- **Rate limits (429) are not retried by LangChain's OpenAI client**; 5xx and network
  errors are (two retries). Anthropic's client retries both.
- **In the Bun binary, never import `node:sqlite` statically**, even behind a dynamic
  import: the bundler hoists it. `node-driver.ts` resolves it at call time.
- **Provider defaults for OpenAI and Ollama model names are unverified guesses**
  (`PROVIDER_DEFAULTS` in `packages/shared`); the Anthropic ones are current. Confirm
  them before release (change 9).
- **Dev builds and the Keychain**: each rebuild has a new ad-hoc signature, so macOS may
  ask for the login password when a debug build reads a key saved by an earlier one.
- **Not done: task 9.2**, the five reference questions against a hosted and a local model
  (`docs/chat-baseline.md`). It needs real keys; the eval harness can absorb it.

### From `investigation-reports` (for changes 7, 8 and 9)

Done: anomaly detection, the investigation graph and reports. **Not done, still open in
its `tasks.md`:**

- **The whole log-analysis track (2.x)**: `LogPort`, the `log show` adapter, the template
  miner, baselines and the two log tools. Investigations therefore have no logs aspect.
- **Notifications and the tray badge (1.6)**: muting a kind is stored, but nothing is
  notified yet. History chart markers and an anomaly detail view (1.7) are also missing.
- **Routing from chat (3.9)**: there is no classifier node. The user starts an
  investigation explicitly (the Investigate button, or from an anomaly), which avoids a
  model call on every chat message. The automatic trigger (3.10) is not implemented.
- **`correlate_window` (3.8)**, the eval registration and comparison with chat (3.12),
  model-chosen charts (4.2), HTML/PDF export (4.7), the faithfulness grader (4.8).

Notes for later changes:

- **Recommendations come from `synthesize`**, not a separate `recommend` node, to save a
  model call. They are advice only; `approved-actions` adds the `actionIntent`.
- **The weekly report is off by default**, because a scheduled report spends tokens.
- **Evidence ids in an investigation come from the runtime**, not graph state, because
  parallel branches need unique ids; they continue the conversation's count.
- **Detector thresholds are fixed** (`DEFAULT_DETECTORS`). Their false positives on the
  eval suite are recorded in `docs/evals.md`; `baseline-memory` is meant to remove them.
- **Opening `metrics.db` read-only needs its `-wal` and `-shm` files** next to it.
