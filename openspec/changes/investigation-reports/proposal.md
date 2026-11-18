# Proposal

## Why

The chat agent answers when asked. The product promise is stronger: notice problems on its
own, investigate them from several angles at once, read system logs to find what is
unusual, and deliver a report with charts. This is also where the LangGraph features worth
learning appear: parallel fan-out, subgraphs, reducers and structured output.

## What Changes

- Add deterministic anomaly detection over recorded metrics (sustained load, memory growth,
  pressure, disk drop, energy drain, thermal throttling, new heavy process, new login item).
- Add system log and crash report analysis: group log lines into patterns, keep a baseline,
  surface new and surging patterns, correlate them with metric anomalies.
- Add the investigation graph: triage, parallel specialist investigators, synthesis into a
  cause with confidence, and recommendations (advice only in this change).
- Route chat questions that need diagnosis to the investigation graph.
- Add reports: scheduled weekly report and on-demand reports, with narrative, facts and
  charts, exportable as HTML and PDF.
- Add notifications for significant anomalies, and anomaly markers on History charts.
- Add Reports view and an Anomalies list.
- Register the investigation graph in the eval harness and publish the comparison against
  the chat baseline.

User-visible outcome: the user is notified when something unusual happens, can open an
explanation with evidence, and receives a weekly report on what consumed the machine.

Out of scope: executing any recommendation (see `approved-actions`), learning what is
normal for this user (see `baseline-memory`; fixed thresholds here), log sources beyond the
unified system log and crash reports.

Safety note: no write actions. Log content is new data reaching the model; it goes through
redaction and only sampled lines of candidate patterns are sent, never bulk logs.

## Capabilities

### New Capabilities
- `anomaly-detection`: which conditions are flagged from metrics, and how they are surfaced.
- `log-analysis`: pattern extraction from system logs and crash reports, and what counts as unusual.
- `investigation`: multi-angle diagnosis producing a cause, confidence, evidence and recommendations.
- `reports`: scheduled and on-demand reports with trustworthy numbers and charts.

### Modified Capabilities

None. (`agent-chat` routes diagnostic questions to the new graph without changing its
specified behavior.)

## Impact

- `packages/agent`: detectors, log adapter and template miner, investigation graph and
  subgraphs, report graph, scheduler, new tools and a `LogPort`.
- `packages/shared`: anomaly, finding, report and chart-spec schemas; new event types.
- `apps/desktop`: notifications, Reports and Anomalies views, History markers, PDF export.
- `packages/evals`: log-fault scenarios, investigation registration, report-faithfulness grader.
- Cost: an investigation uses several model calls in parallel; budgets per investigator apply.
