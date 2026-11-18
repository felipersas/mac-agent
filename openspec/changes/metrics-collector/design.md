# Design

## Context

Depends on `bootstrap-workspace` (Rust module skeleton, typed commands). The schema below
is a cross-change contract: the sidecar reads it directly from `agent-chat` onwards.

## Goals / Non-Goals

**Goals:**
- Cheap, continuous sampling with data sources behind traits so tests never touch the OS.
- A schema that answers "who used what, when" at any range in milliseconds.

**Non-Goals:**
- Collecting while the app is not running (no launch daemon in v1).
- Root-only signals (`powermetrics`), network, GPU, per-process disk I/O.

## Decisions

**D1. Sources behind traits.** `SystemSource`, `ProcessSource`, `PowerSource`,
`LoginItemSource`, `DiskUsageSource`, `Clock`. Real implementations: `sysinfo` for CPU,
memory, processes, disks; `pmset -g batt` / `pmset -g therm` and `ProcessInfo.thermalState`
for power and thermal; `top -l 1 -stats pid,power` sampled every 30s for energy impact;
`memory_pressure`/`vm_stat` for pressure; `~/Library/LaunchAgents`, `/Library/LaunchAgents`,
`/Library/LaunchDaemons` plists and `sfltool dumpbtm` (best effort) for login items.
Alternative: shelling out for everything. Rejected for overhead; shell-outs are limited to
slow, infrequent signals.

**D2. Significance threshold.** A process is stored individually if CPU >= 1% or memory
>= 100 MB or it is in the top 15 by either at that sample; the rest collapse into `other`.
This is looser than the spec minimum (5% / 200 MB) on purpose. Alternative: store all
processes. Rejected: ~500 rows every 5s is 8.6M rows/day.

**D3. Process identity.** `process_identity(id, exe_path, name, bundle_id, app_group)`.
`app_group` is the owning `.app` bundle resolved from the executable path, falling back to
the parent chain. Samples reference `identity_id`, never PID.

**D4. Schema (metrics.db, WAL, `synchronous=NORMAL`).**
- `system_sample(ts, cpu_pct, mem_used, mem_pressure, swap_used, load1, disk_free, battery_pct, on_ac, thermal_state)`
- `process_sample(ts, identity_id, cpu_pct, mem_bytes, energy, threads)`
- `system_rollup_1m|1h(bucket, <metric>_avg, <metric>_max, samples)`
- `process_rollup_1m|1h(bucket, identity_id, cpu_avg, cpu_max, mem_avg, mem_max, energy_sum, samples)`
- `login_item_snapshot(ts, label, path, kind, enabled, first_seen)`
- `disk_usage_snapshot(ts, path, bytes)`
- `power_event(ts, kind)` with kind `sleep | wake | pause | resume | start | stop`
- `meta(key, value)` for schema version and rollup watermarks.
Timestamps are UTC epoch milliseconds. Indexes on `(ts)` and `(identity_id, ts)`.

**D5. Rollup and retention job.** Every minute, roll up closed minutes past the watermark;
hourly for hours. Retention deletes only below the watermark, in batches, followed by
incremental vacuum. On startup the job first catches up. Watermarks make it idempotent.

**D6. Query layer.** One function picks the table by range: <= 2h raw, <= 7d 1-minute,
else 1-hour; then buckets down to <= 2000 points returning `avg` and `max`. The same logic
is documented for the sidecar, which reimplements only the table choice in its adapter.

**D7. Gap handling.** A sample more than 3 intervals after the previous one, without a
`power_event`, inserts a synthetic `sleep` gap. Queries return gaps as explicit segments.

**D8. Writer model.** A single tokio task owns the write connection; samples are batched
per tick in one transaction. Readers (Tauri commands, sidecar) open read-only connections.

**D9. Disk snapshot.** Daily walk of the home directory to depth 2 with a 60-second budget,
low I/O priority, skipping other volumes and TCC-denied folders (recorded as "no access").

## Data flow

OS → source traits → collector task → `metrics.db` → (a) Tauri read commands → UI,
(b) read-only connection → sidecar `MetricsPort` adapter.

## Risks / Trade-offs

- [`top` energy sampling adds overhead] → 30s cadence, measured by the overhead benchmark;
  drop to 60s or disable if the budget is exceeded.
- [`sfltool dumpbtm` may require elevated rights] → treat as optional; launch-agent plists
  are the guaranteed source.
- [Full Disk Access not granted yet] → disk snapshot degrades gracefully; onboarding comes
  in `onboarding-privacy-release`.
- [WAL file growth with long-lived readers] → readers use short transactions; periodic
  `wal_checkpoint(TRUNCATE)`.

Privacy: nothing leaves the machine. LLM cost: none.

## Open Questions

- Exact reference machine for the overhead budget (default: the developer's Mac).
