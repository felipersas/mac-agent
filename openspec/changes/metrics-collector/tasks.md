# Tasks

## 1. Storage foundation

- [x] 1.1 Add `rusqlite` and migrations; create migration 0001 with the schema from design D4; verify a test opens a temp DB and finds every table and index
- [x] 1.2 Implement the single-writer task with batched transactions and read-only connection factory; verify a test writes 10k rows while a reader queries without error
- [x] 1.3 Implement `process_identity` upsert with `app_group` resolution; verify unit tests for `.app` bundles, helpers and bare binaries

## 2. Sources

- [x] 2.1 Define the source traits and `Clock`, with in-memory fakes; verify fakes compile and are used by one collector test
- [x] 2.2 Implement `SystemSource` and `ProcessSource` on `sysinfo`; verify an ignored-by-default integration test prints plausible values on the dev machine
- [x] 2.3 Implement `PowerSource` (battery, AC, thermal) with parser unit tests over captured `pmset` output, including a desktop Mac without battery
- [x] 2.4 Implement energy-impact sampling from `top` with parser tests over captured output
- [x] 2.5 Implement `LoginItemSource` from launch-agent plists (and best-effort `sfltool`); verify parser tests over fixture plists
- [x] 2.6 Implement `DiskUsageSource` with depth, time budget and denied-folder handling; verify tests on a temp directory tree

## 3. Collector

- [x] 3.1 Implement the 5s sampling loop with the significance threshold and `other` aggregation; verify with fake sources that 500 idle processes produce one aggregated row
- [x] 3.2 Implement sleep/wake and gap detection writing `power_event`; verify with a fake clock that an 8-hour jump records a sleep gap and no samples
- [x] 3.3 Implement pause/resume persisted in `meta`; verify a test that no rows are written while paused and the state survives a restart
- [x] 3.4 Isolate per-source failures with rate-limited logging via `tracing`; verify a failing fake source does not stop other signals
- [x] 3.5 Schedule hourly login-item and daily disk snapshots; verify with the fake clock

## 4. Rollups and retention

- [x] 4.1 Implement 1-minute and 1-hour rollups with watermarks; verify the spike scenario (max near 300%, low average) by test
- [x] 4.2 Implement retention below watermark in batches plus incremental vacuum; verify tests for normal expiry and for the closed-for-a-week startup order
- [x] 4.3 Add DB size reporting; verify a command returns the file size

## 5. Query layer and commands

- [x] 5.1 Implement resolution selection and downsampling to <= 2000 points with avg/max and gap segments; verify unit tests for 1h, 7d and 30d ranges
- [x] 5.2 Implement top-consumer queries by process and by app group; verify ranking and share tests
- [x] 5.3 Expose typed commands: `query_series`, `top_consumers`, `list_login_items`, `disk_usage`, `collection_status`, `set_collection_paused`, `delete_history`; verify generated TS bindings compile
- [x] 5.4 Document the read-only schema contract in `docs/metrics-schema.md` for the sidecar; verify every table and column in the doc matches the migration via a test that parses both

## 6. Performance and integration

- [x] 6.1 Add a seeded-data benchmark: 30 days of synthetic rollups; verify the 30-day query returns in under 200 ms and the file is under 500 MB
- [ ] 6.2 Add an overhead benchmark script that samples the app's own CPU and memory for 10 minutes; verify the budget and record numbers in `docs/benchmarks.md`
- [ ] 6.3 Run the app for 24 hours on the dev machine; verify rollups, retention watermark and a recorded sleep gap, and note results in the PR
