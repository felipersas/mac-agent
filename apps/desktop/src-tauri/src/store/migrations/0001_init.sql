CREATE TABLE meta (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
) STRICT;

CREATE TABLE process_identity (
    id INTEGER PRIMARY KEY,
    exe_path TEXT NOT NULL,
    name TEXT NOT NULL,
    bundle_id TEXT,
    app_group TEXT,
    UNIQUE (exe_path, name)
) STRICT;

CREATE TABLE system_sample (
    ts INTEGER PRIMARY KEY,
    cpu_pct REAL,
    mem_used INTEGER,
    mem_pressure INTEGER,
    swap_used INTEGER,
    load1 REAL,
    disk_free INTEGER,
    battery_pct REAL,
    on_ac INTEGER,
    thermal_state INTEGER
) STRICT;

CREATE TABLE process_sample (
    ts INTEGER NOT NULL,
    identity_id INTEGER NOT NULL,
    cpu_pct REAL NOT NULL,
    mem_bytes INTEGER NOT NULL,
    energy REAL,
    threads INTEGER,
    PRIMARY KEY (ts, identity_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX idx_process_sample_identity_ts ON process_sample (identity_id, ts);

CREATE TABLE system_rollup_1m (
    bucket INTEGER PRIMARY KEY,
    cpu_pct_avg REAL, cpu_pct_max REAL,
    mem_used_avg REAL, mem_used_max REAL,
    mem_pressure_avg REAL, mem_pressure_max REAL,
    swap_used_avg REAL, swap_used_max REAL,
    load1_avg REAL, load1_max REAL,
    disk_free_avg REAL, disk_free_max REAL,
    battery_pct_avg REAL, battery_pct_max REAL,
    on_ac_avg REAL, on_ac_max REAL,
    thermal_state_avg REAL, thermal_state_max REAL,
    samples INTEGER NOT NULL
) STRICT;

CREATE TABLE system_rollup_1h (
    bucket INTEGER PRIMARY KEY,
    cpu_pct_avg REAL, cpu_pct_max REAL,
    mem_used_avg REAL, mem_used_max REAL,
    mem_pressure_avg REAL, mem_pressure_max REAL,
    swap_used_avg REAL, swap_used_max REAL,
    load1_avg REAL, load1_max REAL,
    disk_free_avg REAL, disk_free_max REAL,
    battery_pct_avg REAL, battery_pct_max REAL,
    on_ac_avg REAL, on_ac_max REAL,
    thermal_state_avg REAL, thermal_state_max REAL,
    samples INTEGER NOT NULL
) STRICT;

-- `samples` is the number of sampling ticks in the bucket (not the number of
-- ticks the process was individually recorded), so averages treat ticks where a
-- process was below the significance threshold as ~0.
CREATE TABLE process_rollup_1m (
    bucket INTEGER NOT NULL,
    identity_id INTEGER NOT NULL,
    cpu_avg REAL NOT NULL,
    cpu_max REAL NOT NULL,
    mem_avg REAL NOT NULL,
    mem_max INTEGER NOT NULL,
    energy_sum REAL NOT NULL,
    samples INTEGER NOT NULL,
    PRIMARY KEY (bucket, identity_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX idx_process_rollup_1m_identity ON process_rollup_1m (identity_id, bucket);

CREATE TABLE process_rollup_1h (
    bucket INTEGER NOT NULL,
    identity_id INTEGER NOT NULL,
    cpu_avg REAL NOT NULL,
    cpu_max REAL NOT NULL,
    mem_avg REAL NOT NULL,
    mem_max INTEGER NOT NULL,
    energy_sum REAL NOT NULL,
    samples INTEGER NOT NULL,
    PRIMARY KEY (bucket, identity_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX idx_process_rollup_1h_identity ON process_rollup_1h (identity_id, bucket);

CREATE TABLE login_item_snapshot (
    ts INTEGER NOT NULL,
    label TEXT NOT NULL,
    path TEXT NOT NULL,
    kind TEXT NOT NULL,
    enabled INTEGER NOT NULL,
    first_seen INTEGER NOT NULL
) STRICT;
CREATE INDEX idx_login_item_snapshot_ts ON login_item_snapshot (ts);
CREATE INDEX idx_login_item_snapshot_item ON login_item_snapshot (label, path);

CREATE TABLE disk_usage_snapshot (
    ts INTEGER NOT NULL,
    path TEXT NOT NULL,
    bytes INTEGER
) STRICT;
CREATE INDEX idx_disk_usage_snapshot_ts ON disk_usage_snapshot (ts);

CREATE TABLE power_event (
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('sleep', 'wake', 'pause', 'resume', 'start', 'stop'))
) STRICT;
CREATE INDEX idx_power_event_ts ON power_event (ts);
