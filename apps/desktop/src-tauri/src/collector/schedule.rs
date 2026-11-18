//! When the slow snapshots are due. Pure logic over the clock so it is tested
//! without waiting.

pub const LOGIN_ITEM_INTERVAL_MS: i64 = 60 * 60_000;
pub const DISK_USAGE_INTERVAL_MS: i64 = 24 * 60 * 60_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub struct Due {
    pub login_items: bool,
    pub disk_usage: bool,
}

#[derive(Debug, Clone, Copy, Default)]
pub struct Schedule {
    last_login_items: Option<i64>,
    last_disk_usage: Option<i64>,
}

impl Schedule {
    pub fn new(last_disk_usage: Option<i64>) -> Self {
        Self {
            last_login_items: None,
            last_disk_usage,
        }
    }

    /// Marks whatever is due as started, so it is reported only once.
    pub fn due(&mut self, now_ms: i64) -> Due {
        let login_items = is_due(self.last_login_items, now_ms, LOGIN_ITEM_INTERVAL_MS);
        let disk_usage = is_due(self.last_disk_usage, now_ms, DISK_USAGE_INTERVAL_MS);
        if login_items {
            self.last_login_items = Some(now_ms);
        }
        if disk_usage {
            self.last_disk_usage = Some(now_ms);
        }
        Due {
            login_items,
            disk_usage,
        }
    }
}

fn is_due(last: Option<i64>, now_ms: i64, interval_ms: i64) -> bool {
    // A clock that moved backwards also counts as due rather than waiting out the skew.
    last.is_none_or(|last| now_ms - last >= interval_ms || now_ms < last)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn everything_is_due_at_launch_without_history() {
        let mut schedule = Schedule::new(None);
        assert_eq!(
            schedule.due(0),
            Due {
                login_items: true,
                disk_usage: true
            }
        );
        assert_eq!(schedule.due(5_000), Due::default());
    }

    #[test]
    fn login_items_repeat_hourly_and_disk_daily() {
        let mut schedule = Schedule::new(None);
        schedule.due(0);
        assert!(!schedule.due(LOGIN_ITEM_INTERVAL_MS - 1).login_items);
        assert!(schedule.due(LOGIN_ITEM_INTERVAL_MS).login_items);
        assert!(!schedule.due(LOGIN_ITEM_INTERVAL_MS + 1).login_items);
        let due = schedule.due(DISK_USAGE_INTERVAL_MS);
        assert!(due.disk_usage && due.login_items);
        assert!(!schedule.due(DISK_USAGE_INTERVAL_MS + 1).disk_usage);
    }

    #[test]
    fn a_recent_disk_snapshot_from_a_previous_run_defers_the_scan() {
        let mut schedule = Schedule::new(Some(0));
        let due = schedule.due(60_000);
        assert!(due.login_items && !due.disk_usage);
    }
}
