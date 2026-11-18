//! Daily disk-usage snapshot of the home directory: depth-1 and depth-2
//! folders, within a time budget, at low I/O priority, never leaving the
//! volume. Folders macOS refuses to open (no Full Disk Access) are recorded
//! as "no access" rather than as zero.

use std::fs;
use std::os::unix::fs::MetadataExt;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use super::sources::{DiskUsageSource, SourceError, SourceResult};
use crate::store::types::DiskEntry;

/// Report folders down to this depth below the root (1 = top-level folders).
const REPORT_DEPTH: usize = 2;

/// Folders under the home directory that macOS guards with a permission
/// prompt. Merely listing them makes the system ask the user for access, so
/// they are reported as "no access" until onboarding obtains consent.
const CONSENT_GATED: &[&str] = &[
    "Desktop",
    "Documents",
    "Downloads",
    "Pictures",
    "Music",
    "Movies",
    ".Trash",
    "Library/Mobile Documents",
    "Library/CloudStorage",
    "Library/Containers",
    "Library/Group Containers",
    "Library/Mail",
    "Library/Messages",
    "Library/Safari",
    "Library/Calendars",
    "Library/Reminders",
    "Library/Application Support/AddressBook",
];

pub struct HomeDiskUsage {
    root: PathBuf,
    skip: Vec<PathBuf>,
}

impl HomeDiskUsage {
    /// Scans everything under `root`.
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            skip: Vec::new(),
        }
    }

    /// Never lists the given folders (relative to the root).
    pub fn skipping(mut self, relative: &[&str]) -> Self {
        self.skip = relative.iter().map(|path| self.root.join(path)).collect();
        self
    }

    pub fn home() -> SourceResult<Self> {
        std::env::var_os("HOME")
            .map(|home| Self::new(PathBuf::from(home)).skipping(CONSENT_GATED))
            .ok_or_else(|| SourceError("HOME is not set".into()))
    }
}

impl DiskUsageSource for HomeDiskUsage {
    fn scan(&self, budget: Duration) -> SourceResult<Vec<DiskEntry>> {
        let _priority = LowIoPriority::enter();
        let root_meta = fs::metadata(&self.root)
            .map_err(|e| SourceError(format!("{}: {e}", self.root.display())))?;
        let mut walker = Walker {
            deadline: Instant::now() + budget,
            device: root_meta.dev(),
            skip: self.skip.clone(),
            entries: Vec::new(),
        };
        let children = fs::read_dir(&self.root)
            .map_err(|e| SourceError(format!("{}: {e}", self.root.display())))?;
        for child in children.filter_map(Result::ok) {
            let path = child.path();
            if child.file_type().is_ok_and(|t| t.is_dir()) {
                walker.walk(&path, 1);
            }
        }
        Ok(walker.entries)
    }
}

struct Walker {
    deadline: Instant,
    device: u64,
    skip: Vec<PathBuf>,
    entries: Vec<DiskEntry>,
}

struct Walked {
    bytes: u64,
    /// False when part of the tree was not measured (out of time).
    complete: bool,
}

impl Walker {
    fn walk(&mut self, dir: &Path, depth: usize) -> Walked {
        let report = depth <= REPORT_DEPTH;
        if self.skip.iter().any(|skipped| skipped == dir) {
            if report {
                self.push(dir, None);
            }
            return Walked {
                bytes: 0,
                complete: true,
            };
        }
        let read = match fs::read_dir(dir) {
            Ok(read) => read,
            Err(_) => {
                // Denied (or vanished): unknown, not zero.
                if report {
                    self.push(dir, None);
                }
                return Walked {
                    bytes: 0,
                    complete: true,
                };
            }
        };
        let mut bytes = 0;
        let mut complete = true;
        for entry in read.filter_map(Result::ok) {
            if Instant::now() >= self.deadline {
                complete = false;
                break;
            }
            let path = entry.path();
            let Ok(meta) = fs::symlink_metadata(&path) else {
                continue;
            };
            if meta.is_dir() {
                if meta.dev() != self.device {
                    continue;
                }
                let child = self.walk(&path, depth + 1);
                bytes += child.bytes;
                complete &= child.complete;
            } else {
                bytes += meta.blocks() * 512;
            }
        }
        if report {
            self.push(dir, complete.then_some(bytes));
        }
        Walked { bytes, complete }
    }

    fn push(&mut self, path: &Path, bytes: Option<u64>) {
        self.entries.push(DiskEntry {
            path: path.to_string_lossy().into_owned(),
            bytes,
        });
    }
}

// `libc` does not bind this macOS call; values are from <sys/resource.h>.
unsafe extern "C" {
    fn setiopolicy_np(iotype: libc::c_int, scope: libc::c_int, policy: libc::c_int) -> libc::c_int;
}
const IOPOL_TYPE_DISK: libc::c_int = 0;
const IOPOL_SCOPE_THREAD: libc::c_int = 1;
const IOPOL_DEFAULT: libc::c_int = 0;
const IOPOL_THROTTLE: libc::c_int = 3;

/// Throttles this thread's disk I/O while alive so the walk never competes with
/// the user's own work. Best effort: failures are ignored.
struct LowIoPriority;

impl LowIoPriority {
    fn enter() -> Self {
        // SAFETY: plain syscall wrapper with constant arguments.
        unsafe {
            setiopolicy_np(IOPOL_TYPE_DISK, IOPOL_SCOPE_THREAD, IOPOL_THROTTLE);
        }
        Self
    }
}

impl Drop for LowIoPriority {
    fn drop(&mut self) {
        // Blocking pool threads are reused, so restore the default.
        // SAFETY: as above.
        unsafe {
            setiopolicy_np(IOPOL_TYPE_DISK, IOPOL_SCOPE_THREAD, IOPOL_DEFAULT);
        }
    }
}

#[cfg(test)]
mod tests {
    use std::os::unix::fs::PermissionsExt;

    use super::*;

    fn write(path: &Path, len: usize) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap_or_else(|e| panic!("{e}"));
        }
        fs::write(path, vec![7u8; len]).unwrap_or_else(|e| panic!("{e}"));
    }

    fn find<'a>(entries: &'a [DiskEntry], suffix: &str) -> Option<&'a DiskEntry> {
        entries.iter().find(|e| e.path.ends_with(suffix))
    }

    #[test]
    fn reports_two_levels_and_sums_the_whole_tree() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        write(&dir.path().join("a/top.bin"), 100_000);
        write(&dir.path().join("a/sub1/mid.bin"), 200_000);
        write(&dir.path().join("a/sub1/deep/low.bin"), 400_000);
        write(&dir.path().join("b/small.bin"), 10);

        let entries = HomeDiskUsage::new(dir.path().to_path_buf())
            .scan(Duration::from_secs(30))
            .unwrap_or_else(|e| panic!("{e}"));

        let size = |suffix: &str| find(&entries, suffix).and_then(|e| e.bytes);
        assert!(
            size("/a").is_some_and(|b| b >= 700_000),
            "a includes everything below it"
        );
        assert!(size("/a/sub1").is_some_and(|b| (600_000..700_000).contains(&b)));
        assert!(size("/b").is_some_and(|b| b > 0 && b < 100_000));
        assert!(
            find(&entries, "/a/sub1/deep").is_none(),
            "depth 3 is not reported"
        );
    }

    #[test]
    fn denied_folders_are_recorded_as_no_access() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        write(&dir.path().join("open/file.bin"), 1000);
        let locked = dir.path().join("locked");
        write(&locked.join("secret.bin"), 1000);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o000))
            .unwrap_or_else(|e| panic!("{e}"));

        let entries = HomeDiskUsage::new(dir.path().to_path_buf())
            .scan(Duration::from_secs(30))
            .unwrap_or_else(|e| panic!("{e}"));
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755))
            .unwrap_or_else(|e| panic!("{e}"));

        assert_eq!(find(&entries, "/locked").map(|e| e.bytes), Some(None));
        assert!(find(&entries, "/open").and_then(|e| e.bytes).is_some());
    }

    #[test]
    fn an_exhausted_budget_marks_folders_unknown_instead_of_wrong() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        write(&dir.path().join("a/file.bin"), 1000);
        let entries = HomeDiskUsage::new(dir.path().to_path_buf())
            .scan(Duration::ZERO)
            .unwrap_or_else(|e| panic!("{e}"));
        assert_eq!(find(&entries, "/a").map(|e| e.bytes), Some(None));
    }

    #[test]
    fn consent_gated_folders_are_never_listed() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        write(&dir.path().join("Documents/secret.txt"), 4096);
        write(&dir.path().join("Library/Mail/inbox"), 4096);
        write(&dir.path().join("Library/Caches/blob"), 4096);

        let entries = HomeDiskUsage::new(dir.path().to_path_buf())
            .skipping(&["Documents", "Library/Mail"])
            .scan(Duration::from_secs(30))
            .unwrap_or_else(|e| panic!("{e}"));

        assert_eq!(find(&entries, "/Documents").map(|e| e.bytes), Some(None));
        assert_eq!(find(&entries, "/Library/Mail").map(|e| e.bytes), Some(None));
        assert!(find(&entries, "/Library/Caches").is_some_and(|e| e.bytes.is_some()));
        // The skipped contents are not counted in the parent either.
        let library = find(&entries, "/Library")
            .and_then(|e| e.bytes)
            .unwrap_or(0);
        let caches = find(&entries, "/Library/Caches")
            .and_then(|e| e.bytes)
            .unwrap_or(0);
        assert_eq!(library, caches);
    }

    #[test]
    fn symlinks_are_not_followed() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        write(&dir.path().join("real/big.bin"), 500_000);
        fs::create_dir_all(dir.path().join("links")).unwrap_or_else(|e| panic!("{e}"));
        std::os::unix::fs::symlink(dir.path().join("real"), dir.path().join("links/to-real"))
            .unwrap_or_else(|e| panic!("{e}"));
        let entries = HomeDiskUsage::new(dir.path().to_path_buf())
            .scan(Duration::from_secs(30))
            .unwrap_or_else(|e| panic!("{e}"));
        assert!(
            find(&entries, "/links")
                .and_then(|e| e.bytes)
                .is_some_and(|b| b < 100_000)
        );
    }

    #[test]
    #[ignore = "reads the real machine"]
    fn real_home_scan_prints_plausible_values() {
        let source = HomeDiskUsage::home().unwrap_or_else(|e| panic!("{e}"));
        let started = Instant::now();
        let mut entries = source
            .scan(Duration::from_secs(60))
            .unwrap_or_else(|e| panic!("{e}"));
        println!(
            "scanned in {:?}, {} entries",
            started.elapsed(),
            entries.len()
        );
        entries.sort_by_key(|e| std::cmp::Reverse(e.bytes));
        for entry in entries.iter().take(8) {
            println!("  {:?} {}", entry.bytes.map(|b| b / 1_000_000), entry.path);
        }
        assert!(!entries.is_empty());
    }
}
