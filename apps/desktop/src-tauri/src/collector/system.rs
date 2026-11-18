//! `SystemSource` and `ProcessSource` on top of `sysinfo`.

use std::ffi::CString;

use sysinfo::{Disks, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use super::sources::{
    ProcessReading, ProcessSource, SourceError, SourceResult, SystemReading, SystemSource,
};

/// APFS shares one container between the read-only system volume and the data
/// volume, so free space is reported on the data volume.
const BOOT_VOLUME_CANDIDATES: [&str; 2] = ["/System/Volumes/Data", "/"];

pub struct SysinfoSystem {
    system: System,
    disks: Disks,
}

impl SysinfoSystem {
    pub fn new() -> SourceResult<Self> {
        let mut system = System::new().map_err(sysinfo_error)?;
        // Usage is a delta between two refreshes; prime it so the first sample is meaningful.
        system.refresh_cpu_usage();
        Ok(Self {
            system,
            disks: Disks::new_with_refreshed_list().map_err(sysinfo_error)?,
        })
    }
}

fn sysinfo_error(error: sysinfo::Error) -> SourceError {
    SourceError(format!("sysinfo: {error}"))
}

impl SystemSource for SysinfoSystem {
    fn read(&mut self) -> SourceResult<SystemReading> {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.disks.refresh(true);

        let disk_free = BOOT_VOLUME_CANDIDATES
            .iter()
            .find_map(|mount| {
                self.disks
                    .iter()
                    .find(|disk| disk.mount_point() == std::path::Path::new(mount))
            })
            .map(sysinfo::Disk::available_space)
            .ok_or_else(|| SourceError("boot volume not found".into()))?;

        Ok(SystemReading {
            cpu_pct: f64::from(self.system.global_cpu_usage()),
            mem_used: self.system.used_memory(),
            mem_pressure: memory_pressure(),
            swap_used: self.system.used_swap(),
            load1: System::load_average().map_err(sysinfo_error)?.one,
            disk_free,
        })
    }
}

/// Kernel memory-pressure level: 1 normal, 2 warning, 4 critical.
fn memory_pressure() -> Option<u8> {
    let name = CString::new("kern.memorystatus_vm_pressure_level").ok()?;
    let mut level: libc::c_int = 0;
    let mut size = std::mem::size_of::<libc::c_int>();
    // SAFETY: `name` is NUL-terminated, and `level`/`size` are valid for writes
    // of exactly `size` bytes, as sysctlbyname requires.
    let status = unsafe {
        libc::sysctlbyname(
            name.as_ptr(),
            (&raw mut level).cast(),
            &raw mut size,
            std::ptr::null_mut(),
            0,
        )
    };
    if status != 0 {
        return None;
    }
    match level {
        1 => Some(0),
        2 => Some(1),
        4 => Some(2),
        _ => None,
    }
}

/// Stands in when sysinfo cannot initialize, so the app still starts and the
/// failure is reported (rate limited) instead of crashing.
pub struct Unavailable(pub String);

impl SystemSource for Unavailable {
    fn read(&mut self) -> SourceResult<SystemReading> {
        Err(SourceError(self.0.clone()))
    }
}

impl ProcessSource for Unavailable {
    fn read(&mut self) -> SourceResult<Vec<ProcessReading>> {
        Err(SourceError(self.0.clone()))
    }
}

impl super::sources::DiskUsageSource for Unavailable {
    fn scan(
        &self,
        _budget: std::time::Duration,
    ) -> SourceResult<Vec<crate::store::types::DiskEntry>> {
        Err(SourceError(self.0.clone()))
    }
}

pub fn system_source() -> Box<dyn SystemSource> {
    match SysinfoSystem::new() {
        Ok(source) => Box::new(source),
        Err(error) => Box::new(Unavailable(error.to_string())),
    }
}

pub fn process_source() -> Box<dyn ProcessSource> {
    match SysinfoProcesses::new() {
        Ok(source) => Box::new(source),
        Err(error) => Box::new(Unavailable(error.to_string())),
    }
}

pub struct SysinfoProcesses {
    system: System,
}

impl SysinfoProcesses {
    pub fn new() -> SourceResult<Self> {
        Ok(Self {
            system: System::new().map_err(sysinfo_error)?,
        })
    }
}

impl ProcessSource for SysinfoProcesses {
    fn read(&mut self) -> SourceResult<Vec<ProcessReading>> {
        let kind = ProcessRefreshKind::nothing()
            .with_cpu()
            .with_memory()
            .with_exe(UpdateKind::OnlyIfNotSet);
        self.system
            .refresh_processes_specifics(ProcessesToUpdate::All, true, kind);
        Ok(self
            .system
            .processes()
            .iter()
            .map(|(pid, process)| ProcessReading {
                pid: pid.as_u32(),
                parent_pid: process.parent().map(sysinfo::Pid::as_u32),
                name: process.name().to_string_lossy().into_owned(),
                exe_path: process.exe().map(|p| p.to_string_lossy().into_owned()),
                cpu_pct: f64::from(process.cpu_usage()),
                mem_bytes: process.memory(),
                // sysinfo does not expose thread counts on macOS.
                threads: None,
            })
            .collect())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Reads the real machine; run with `cargo test -- --ignored --nocapture`.
    #[test]
    #[ignore = "reads the real machine"]
    fn real_sources_print_plausible_values() {
        let mut system = SysinfoSystem::new().unwrap_or_else(|e| panic!("{e}"));
        let mut processes = SysinfoProcesses::new().unwrap_or_else(|e| panic!("{e}"));
        // CPU and process usage are deltas, so take two readings.
        let _ = system.read();
        let _ = processes.read();
        std::thread::sleep(std::time::Duration::from_secs(2));

        let reading = system.read().unwrap_or_else(|e| panic!("{e}"));
        println!("system: {reading:#?}");
        assert!((0.0..=100.0).contains(&reading.cpu_pct));
        assert!(reading.mem_used > 0 && reading.disk_free > 0);

        let mut all = processes.read().unwrap_or_else(|e| panic!("{e}"));
        all.sort_by_key(|p| std::cmp::Reverse(p.mem_bytes));
        println!("{} processes; top 5 by memory:", all.len());
        for p in all.iter().take(5) {
            println!(
                "  pid={} parent={:?} {:>8.1}% {:>6} MB {} ({:?})",
                p.pid,
                p.parent_pid,
                p.cpu_pct,
                p.mem_bytes / 1024 / 1024,
                p.name,
                p.exe_path
            );
        }
        assert!(all.len() > 50);
    }
}
