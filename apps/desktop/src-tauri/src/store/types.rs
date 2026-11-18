//! Types shared between the store, the collector and the Tauri commands.
//!
//! Timestamps and byte counts crossing IPC are `f64` because JavaScript numbers
//! are doubles and tauri-specta rejects 64-bit integers.

use serde::{Deserialize, Serialize};

use super::identity::IdentityKey;

/// Raw rows written for one sampling tick, in one transaction.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WriteBatch {
    pub ts: i64,
    pub system: Option<SystemRow>,
    pub processes: Vec<ProcessRow>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct SystemRow {
    pub cpu_pct: Option<f64>,
    pub mem_used: Option<i64>,
    /// 0 normal, 1 warning, 2 critical.
    pub mem_pressure: Option<i64>,
    pub swap_used: Option<i64>,
    pub load1: Option<f64>,
    pub disk_free: Option<i64>,
    pub battery_pct: Option<f64>,
    pub on_ac: Option<bool>,
    /// 0 nominal, 1 fair, 2 serious, 3 critical.
    pub thermal_state: Option<i64>,
}

#[derive(Debug, Clone, PartialEq)]
pub struct ProcessRow {
    pub identity: IdentityKey,
    pub cpu_pct: f64,
    pub mem_bytes: i64,
    pub energy: Option<f64>,
    pub threads: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PowerEventKind {
    Sleep,
    Wake,
    Pause,
    Resume,
    Start,
    Stop,
}

impl PowerEventKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Sleep => "sleep",
            Self::Wake => "wake",
            Self::Pause => "pause",
            Self::Resume => "resume",
            Self::Start => "start",
            Self::Stop => "stop",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "sleep" => Self::Sleep,
            "wake" => Self::Wake,
            "pause" => Self::Pause,
            "resume" => Self::Resume,
            "start" => Self::Start,
            "stop" => Self::Stop,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum SystemMetric {
    CpuPct,
    MemUsed,
    MemPressure,
    SwapUsed,
    Load1,
    DiskFree,
    BatteryPct,
    OnAc,
    ThermalState,
}

impl SystemMetric {
    /// Column name in `system_sample`; rollups append `_avg` / `_max`.
    pub fn column(self) -> &'static str {
        match self {
            Self::CpuPct => "cpu_pct",
            Self::MemUsed => "mem_used",
            Self::MemPressure => "mem_pressure",
            Self::SwapUsed => "swap_used",
            Self::Load1 => "load1",
            Self::DiskFree => "disk_free",
            Self::BatteryPct => "battery_pct",
            Self::OnAc => "on_ac",
            Self::ThermalState => "thermal_state",
        }
    }
}

pub const SYSTEM_METRICS: [SystemMetric; 9] = [
    SystemMetric::CpuPct,
    SystemMetric::MemUsed,
    SystemMetric::MemPressure,
    SystemMetric::SwapUsed,
    SystemMetric::Load1,
    SystemMetric::DiskFree,
    SystemMetric::BatteryPct,
    SystemMetric::OnAc,
    SystemMetric::ThermalState,
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum ProcessMetric {
    Cpu,
    Memory,
    /// `top` energy-impact score. Its maximum is not tracked in rollups, so
    /// summarized points report the average as the maximum.
    Energy,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum SeriesTarget {
    #[serde(rename_all = "camelCase")]
    System { metric: SystemMetric },
    #[serde(rename_all = "camelCase")]
    Process {
        identity_id: u32,
        metric: ProcessMetric,
    },
    /// Every process of one application, summed per tick. `app_group` is the
    /// name `top_consumers` returns when grouping by application.
    #[serde(rename_all = "camelCase")]
    App {
        app_group: String,
        metric: ProcessMetric,
    },
    /// Every recorded process summed per tick, `other` included.
    #[serde(rename_all = "camelCase")]
    AllProcesses { metric: ProcessMetric },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SeriesRequest {
    pub target: SeriesTarget,
    pub from_ms: f64,
    pub to_ms: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum Resolution {
    Raw,
    Minute,
    Hour,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SeriesPoint {
    pub ts: f64,
    pub avg: f64,
    pub max: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GapKind {
    Sleep,
    Paused,
    /// The app was not running.
    Stopped,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct GapSegment {
    pub start: f64,
    pub end: f64,
    pub kind: GapKind,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct SeriesResponse {
    pub resolution: Resolution,
    pub bucket_ms: f64,
    pub points: Vec<SeriesPoint>,
    pub gaps: Vec<GapSegment>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum TopMetric {
    Cpu,
    Memory,
    Energy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum GroupBy {
    Process,
    AppGroup,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TopRequest {
    pub metric: TopMetric,
    pub group_by: GroupBy,
    pub from_ms: f64,
    pub to_ms: f64,
    pub limit: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct TopEntry {
    /// Set when grouping by process.
    pub identity_id: Option<u32>,
    pub name: String,
    pub app_group: Option<String>,
    /// Average over every tick in the range; ticks without the entry count as 0.
    pub avg: f64,
    /// Not tracked for energy.
    pub max: Option<f64>,
    /// Fraction (0..1) of the summed average of everything recorded, `other` included.
    pub share: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub enum LoginItemKind {
    UserAgent,
    SystemAgent,
    SystemDaemon,
    BackgroundItem,
}

impl LoginItemKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::UserAgent => "user_agent",
            Self::SystemAgent => "system_agent",
            Self::SystemDaemon => "system_daemon",
            Self::BackgroundItem => "background_item",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        Some(match value {
            "user_agent" => Self::UserAgent,
            "system_agent" => Self::SystemAgent,
            "system_daemon" => Self::SystemDaemon,
            "background_item" => Self::BackgroundItem,
            _ => return None,
        })
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct LoginItem {
    pub label: String,
    pub path: String,
    pub kind: LoginItemKind,
    pub enabled: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LoginItemRecord {
    pub label: String,
    pub path: String,
    pub kind: LoginItemKind,
    pub enabled: bool,
    pub first_seen: f64,
    /// First seen after the very first snapshot.
    pub is_new: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiskEntry {
    pub path: String,
    /// `None` when the folder could not be read or the scan ran out of time.
    pub bytes: Option<u64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageRecord {
    pub path: String,
    pub bytes: Option<f64>,
    pub no_access: bool,
    /// Size in the snapshot before this one, when it was measured then.
    pub previous_bytes: Option<f64>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct DiskUsageSnapshot {
    pub ts: Option<f64>,
    /// Time of the snapshot the deltas compare against.
    pub previous_ts: Option<f64>,
    pub entries: Vec<DiskUsageRecord>,
}

/// The most recent system sample, for live gauges and the menu bar.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct LiveSnapshot {
    pub ts: f64,
    pub cpu_pct: Option<f64>,
    pub mem_used: Option<f64>,
    /// Installed memory in bytes.
    pub mem_total: f64,
    /// 0 normal, 1 warning, 2 critical.
    pub mem_pressure: Option<u8>,
    pub swap_used: Option<f64>,
    pub load1: Option<f64>,
    pub disk_free: Option<f64>,
    pub battery_pct: Option<f64>,
    pub on_ac: Option<bool>,
    /// 0 nominal, 1 fair, 2 serious, 3 critical.
    pub thermal_state: Option<u8>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, specta::Type)]
#[serde(rename_all = "camelCase")]
pub struct CollectionStatus {
    pub paused: bool,
    pub last_sample_ts: Option<f64>,
    pub db_size_bytes: f64,
    pub sample_interval_ms: f64,
}
