# metrics.db schema contract

`metrics.db` is written only by the Rust collector (`apps/desktop/src-tauri`). Every other
component, including the agent sidecar, reads it through a **read-only** connection. This
document is the contract for those readers. A test (`store::migrations::tests::schema_doc_matches_migrations`)
compares the table and column lists below with the migrations, so they cannot drift.

Location: `metrics.db` in the app data directory (`~/Library/Application Support/<bundle id>/`).

## Opening the database

```sql
-- open with SQLITE_OPEN_READ_ONLY, then:
PRAGMA query_only = ON;
PRAGMA busy_timeout = 5000;
```

- The file is in WAL mode. Keep read transactions short: a long-lived reader stops the
  collector from truncating the WAL.
- Never write, migrate or vacuum from a reader. Check `meta.schema_version` and refuse to
  run against a version you do not know. Changes within a version are additive only.
- All timestamps are **UTC epoch milliseconds** (`INTEGER`). Byte counts are bytes.

## Tables

### `meta`

Key/value settings. Known keys: `schema_version`, `collection_paused` (`1`/`0`),
`rollup_1m_watermark` and `rollup_1h_watermark` (epoch ms; everything before it is rolled up),
`last_disk_snapshot_ts`.

| Column  | Type | Description    |
| ------- | ---- | -------------- |
| `key`   | TEXT | Setting name.  |
| `value` | TEXT | Setting value. |

### `process_identity`

One row per distinct executable. Samples reference `id`, never a PID, so a restarted app is
one continuous series.

| Column      | Type    | Description                                                                                                                                                             |
| ----------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`        | INTEGER | Identity id.                                                                                                                                                            |
| `exe_path`  | TEXT    | Executable path; empty when macOS hides it.                                                                                                                             |
| `name`      | TEXT    | Process name.                                                                                                                                                           |
| `bundle_id` | TEXT    | `CFBundleIdentifier` of the owning app when known, else NULL.                                                                                                           |
| `app_group` | TEXT    | Name of the owning `.app` (outermost bundle, or the parent process's app). NULL for plain binaries. Sum identities sharing an `app_group` to get per-application usage. |

The row with `exe_path = ''` and `name = 'other'` is the aggregate of every process that was
below the significance threshold at that sample. Include it when computing totals and
shares; do not present it as a real process.

### `system_sample`

Raw system samples, one per 5 seconds, kept 48 hours.

| Column          | Type    | Description                                                |
| --------------- | ------- | ---------------------------------------------------------- |
| `ts`            | INTEGER | Sample time.                                               |
| `cpu_pct`       | REAL    | Whole-machine CPU, 0 to 100.                               |
| `mem_used`      | INTEGER | Used memory in bytes.                                      |
| `mem_pressure`  | INTEGER | 0 normal, 1 warning, 2 critical. NULL if unknown.          |
| `swap_used`     | INTEGER | Swap in bytes.                                             |
| `load1`         | REAL    | 1-minute load average.                                     |
| `disk_free`     | INTEGER | Free bytes on the boot volume.                             |
| `battery_pct`   | REAL    | 0 to 100. NULL on a Mac without a battery.                 |
| `on_ac`         | INTEGER | 1 on AC power, 0 on battery, NULL unknown.                 |
| `thermal_state` | INTEGER | 0 nominal, 1 fair, 2 serious, 3 critical. NULL if unknown. |

### `process_sample`

Raw per-process samples, kept 48 hours. Only significant processes appear (CPU >= 1%, or
memory >= 100 MB, or in the top 15 by either), plus the `other` aggregate on every tick. A
process missing at a tick was below the threshold; treat it as ~0, not as absent time.

| Column        | Type    | Description                                                                                                  |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `ts`          | INTEGER | Sample time.                                                                                                 |
| `identity_id` | INTEGER | `process_identity.id`.                                                                                       |
| `cpu_pct`     | REAL    | Percent of one core; above 100 for multi-threaded work.                                                      |
| `mem_bytes`   | INTEGER | Resident memory in bytes.                                                                                    |
| `energy`      | REAL    | `top` energy-impact score, refreshed about once a minute and held between refreshes. NULL when not measured. |
| `threads`     | INTEGER | Always NULL on macOS today.                                                                                  |

### `system_rollup_1m`

One row per closed minute, kept 30 days. Same metrics as `system_sample`; each has `_avg` and
`_max` (NULL when the metric had no data in the bucket).

| Column              | Type    | Description                          |
| ------------------- | ------- | ------------------------------------ |
| `bucket`            | INTEGER | Start of the minute.                 |
| `cpu_pct_avg`       | REAL    | Average of `cpu_pct`.                |
| `cpu_pct_max`       | REAL    | Maximum of `cpu_pct`.                |
| `mem_used_avg`      | REAL    | Average of `mem_used`.               |
| `mem_used_max`      | REAL    | Maximum of `mem_used`.               |
| `mem_pressure_avg`  | REAL    | Average of `mem_pressure`.           |
| `mem_pressure_max`  | REAL    | Maximum of `mem_pressure`.           |
| `swap_used_avg`     | REAL    | Average of `swap_used`.              |
| `swap_used_max`     | REAL    | Maximum of `swap_used`.              |
| `load1_avg`         | REAL    | Average of `load1`.                  |
| `load1_max`         | REAL    | Maximum of `load1`.                  |
| `disk_free_avg`     | REAL    | Average of `disk_free`.              |
| `disk_free_max`     | REAL    | Maximum of `disk_free`.              |
| `battery_pct_avg`   | REAL    | Average of `battery_pct`.            |
| `battery_pct_max`   | REAL    | Maximum of `battery_pct`.            |
| `on_ac_avg`         | REAL    | Fraction of samples on AC.           |
| `on_ac_max`         | REAL    | Maximum of `on_ac`.                  |
| `thermal_state_avg` | REAL    | Average of `thermal_state`.          |
| `thermal_state_max` | REAL    | Maximum of `thermal_state`.          |
| `samples`           | INTEGER | Number of raw samples in the bucket. |

### `system_rollup_1h`

One row per closed hour, kept 365 days. Same columns as `system_rollup_1m`; averages are
weighted by the minute rollups' `samples`.

| Column              | Type    | Description                          |
| ------------------- | ------- | ------------------------------------ |
| `bucket`            | INTEGER | Start of the hour.                   |
| `cpu_pct_avg`       | REAL    | Average of `cpu_pct`.                |
| `cpu_pct_max`       | REAL    | Maximum of `cpu_pct`.                |
| `mem_used_avg`      | REAL    | Average of `mem_used`.               |
| `mem_used_max`      | REAL    | Maximum of `mem_used`.               |
| `mem_pressure_avg`  | REAL    | Average of `mem_pressure`.           |
| `mem_pressure_max`  | REAL    | Maximum of `mem_pressure`.           |
| `swap_used_avg`     | REAL    | Average of `swap_used`.              |
| `swap_used_max`     | REAL    | Maximum of `swap_used`.              |
| `load1_avg`         | REAL    | Average of `load1`.                  |
| `load1_max`         | REAL    | Maximum of `load1`.                  |
| `disk_free_avg`     | REAL    | Average of `disk_free`.              |
| `disk_free_max`     | REAL    | Maximum of `disk_free`.              |
| `battery_pct_avg`   | REAL    | Average of `battery_pct`.            |
| `battery_pct_max`   | REAL    | Maximum of `battery_pct`.            |
| `on_ac_avg`         | REAL    | Fraction of samples on AC.           |
| `on_ac_max`         | REAL    | Maximum of `on_ac`.                  |
| `thermal_state_avg` | REAL    | Average of `thermal_state`.          |
| `thermal_state_max` | REAL    | Maximum of `thermal_state`.          |
| `samples`           | INTEGER | Number of raw samples in the bucket. |

### `process_rollup_1m`

Per-process summary of one closed minute, kept 30 days.

| Column        | Type    | Description                                                                                                  |
| ------------- | ------- | ------------------------------------------------------------------------------------------------------------ |
| `bucket`      | INTEGER | Start of the minute.                                                                                         |
| `identity_id` | INTEGER | `process_identity.id`.                                                                                       |
| `cpu_avg`     | REAL    | Sum of CPU over the bucket divided by `samples`: ticks where the process was below the threshold count as 0. |
| `cpu_max`     | REAL    | Highest CPU in any single sample.                                                                            |
| `mem_avg`     | REAL    | Same averaging for memory, in bytes.                                                                         |
| `mem_max`     | INTEGER | Highest memory in any single sample.                                                                         |
| `energy_sum`  | REAL    | Sum of the held energy scores over the bucket; `energy_sum / samples` is the average.                        |
| `samples`     | INTEGER | Number of sampling ticks in the bucket (the same for every identity in it).                                  |

### `process_rollup_1h`

Same as `process_rollup_1m` for one closed hour, kept 365 days.

| Column        | Type    | Description                                           |
| ------------- | ------- | ----------------------------------------------------- |
| `bucket`      | INTEGER | Start of the hour.                                    |
| `identity_id` | INTEGER | `process_identity.id`.                                |
| `cpu_avg`     | REAL    | Time-weighted average CPU, absent ticks counted as 0. |
| `cpu_max`     | REAL    | Highest CPU in any single sample of the hour.         |
| `mem_avg`     | REAL    | Time-weighted average memory in bytes.                |
| `mem_max`     | INTEGER | Highest memory in any single sample of the hour.      |
| `energy_sum`  | REAL    | Sum of the held energy scores over the hour.          |
| `samples`     | INTEGER | Number of sampling ticks in the hour.                 |

### `login_item_snapshot`

Login items and launch agents, snapshotted at launch and hourly; snapshots older than 30
days are pruned (the latest is always kept). Read the rows with the greatest `ts` for the
current list.

| Column       | Type    | Description                                                                                          |
| ------------ | ------- | ---------------------------------------------------------------------------------------------------- |
| `ts`         | INTEGER | Snapshot time.                                                                                       |
| `label`      | TEXT    | Launchd label or item identifier.                                                                    |
| `path`       | TEXT    | Plist or bundle path.                                                                                |
| `kind`       | TEXT    | `user_agent`, `system_agent`, `system_daemon` or `background_item`.                                  |
| `enabled`    | INTEGER | 1 enabled, 0 disabled.                                                                               |
| `first_seen` | INTEGER | When the item first appeared. An item whose `first_seen` is later than the earliest snapshot is new. |

### `disk_usage_snapshot`

Daily sizes of the home folder's top-level folders and their children (depth 2), kept 365 days.

| Column  | Type    | Description                                                                                                 |
| ------- | ------- | ----------------------------------------------------------------------------------------------------------- |
| `ts`    | INTEGER | Snapshot time.                                                                                              |
| `path`  | TEXT    | Folder path.                                                                                                |
| `bytes` | INTEGER | Allocated size. NULL means unknown: no access (Full Disk Access missing) or the scan's time budget ran out. |

### `power_event`

Lifecycle events, kept 365 days.

| Column | Type    | Description                                            |
| ------ | ------- | ------------------------------------------------------ |
| `ts`   | INTEGER | Event time.                                            |
| `kind` | TEXT    | `sleep`, `wake`, `pause`, `resume`, `start` or `stop`. |

## Reading it correctly

**Choosing the table.** Let `len = to - from`. Use raw tables when `len <= 2h` and `from` is
within the last 48h; otherwise the 1-minute rollups when `len <= 7d` and `from` is within the
last 30 days; otherwise the 1-hour rollups. (The age condition matters: a one-hour window from
last week has no raw rows left.) Keep series to at most 2000 points by grouping on
`bucket / width * width`, using `SUM(avg * samples) / SUM(samples)` for averages and `MAX(max)`
for maxima. The newest partial minute or hour is not in the rollups yet.

**Gaps.** Time with no data is explicit, never zero. Walk `power_event` in time order: a
`sleep` is closed by the next `wake` or `start`; a `pause` only by `resume` (a restart while
paused does not end it); a `stop` by the next `start`. The collector also writes a synthetic
`sleep`/`wake` pair when it sees more than 3 sampling intervals of silence with no other event,
and a synthetic `stop` when the previous run ended without one (crash or power loss). Do not
interpolate across gaps.

**Averages of processes.** `cpu_avg` and `mem_avg` already divide by every tick, so summing
them across identities gives the group's average. Per-group maxima cannot be derived exactly
from rollups: summing per-identity maxima gives an upper bound.
