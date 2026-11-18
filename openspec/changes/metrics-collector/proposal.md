# Proposal

## Why

The agent can only explain why the Mac was slow yesterday if something was recording
yesterday. A lightweight, always-on collector with bounded storage is the foundation for
the dashboard, the investigations, the reports and the evals.

## What Changes

- Add a background collector in the Rust core that samples system-wide and per-process
  resource usage at a fixed interval while the app is running.
- Record: CPU, memory, memory pressure, swap, load, disk free space, battery level and power
  source, thermal state, energy impact per process, and sleep/wake events.
- Take slower snapshots of disk usage by top-level folders and of login items / launch agents.
- Store everything in `metrics.db` (SQLite, WAL) with raw samples, 1-minute and 1-hour
  rollups, and automatic retention.
- Expose typed read commands (time series, top consumers, snapshots) for the UI, and a
  documented read-only schema for the sidecar.
- Keep the collector within a strict overhead budget and make it pausable.

User-visible outcome: none directly; after this change the app silently builds a history
that `app-shell-dashboard` will display.

Out of scope: charts and UI, anomaly detection, log collection, any LLM usage, network and
GPU metrics, per-process disk I/O.

This change performs no write actions on the user's system besides its own database, and
does not touch the safety invariants.

## Capabilities

### New Capabilities
- `metrics-collection`: what is sampled, how often, with what overhead, and how collection
  behaves across sleep, pause and errors.
- `metrics-storage`: how samples are stored, rolled up, retained and queried.

### Modified Capabilities

None.

## Impact

- `apps/desktop/src-tauri`: `collector`, `store`, `commands` modules.
- `packages/shared`: generated command types; documented `metrics.db` schema that the sidecar
  reads in `agent-chat`.
- New Rust dependencies: `sysinfo`, `rusqlite`, `tokio`, a migrations helper.
- Disk: database expected to stay under 500 MB at steady state.
- Privacy: process names and executable paths are stored locally only.
