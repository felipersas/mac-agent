//! Rate-limited logging of repeated source failures: the first failure of a
//! signal is logged, then at most one summary per interval while it persists.

use std::collections::HashMap;
use std::fmt::Display;

const DEFAULT_INTERVAL_MS: i64 = 10 * 60_000;

#[derive(Default)]
struct State {
    suppressed: u64,
    last_logged_ms: i64,
}

pub struct FailureLog {
    interval_ms: i64,
    states: HashMap<&'static str, State>,
    emitted: u64,
}

impl Default for FailureLog {
    fn default() -> Self {
        Self::new(DEFAULT_INTERVAL_MS)
    }
}

impl FailureLog {
    pub fn new(interval_ms: i64) -> Self {
        Self {
            interval_ms,
            states: HashMap::new(),
            emitted: 0,
        }
    }

    /// Log lines emitted so far; lets tests prove the rate limit.
    pub fn emitted(&self) -> u64 {
        self.emitted
    }

    /// Returns whether a log line was emitted.
    pub fn failure(&mut self, signal: &'static str, error: &dyn Display, now_ms: i64) -> bool {
        let logged = self.record(signal, error, now_ms);
        self.emitted += u64::from(logged);
        logged
    }

    fn record(&mut self, signal: &'static str, error: &dyn Display, now_ms: i64) -> bool {
        match self.states.get_mut(signal) {
            None => {
                tracing::warn!(signal, %error, "metric source failed");
                self.states.insert(
                    signal,
                    State {
                        suppressed: 0,
                        last_logged_ms: now_ms,
                    },
                );
                true
            }
            Some(state) if now_ms - state.last_logged_ms >= self.interval_ms => {
                tracing::warn!(signal, %error, repeated = state.suppressed, "metric source still failing");
                state.suppressed = 0;
                state.last_logged_ms = now_ms;
                true
            }
            Some(state) => {
                state.suppressed += 1;
                false
            }
        }
    }

    pub fn success(&mut self, signal: &'static str) {
        if self.states.remove(signal).is_some() {
            tracing::info!(signal, "metric source recovered");
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn logs_once_then_once_per_interval() {
        let mut log = FailureLog::new(1000);
        let emitted: Vec<bool> = [0, 10, 20, 999, 1000, 1500, 2100]
            .iter()
            .map(|now| log.failure("battery", &"boom", *now))
            .collect();
        assert_eq!(emitted, vec![true, false, false, false, true, false, true]);
    }

    #[test]
    fn recovery_resets_the_limiter() {
        let mut log = FailureLog::new(1000);
        assert!(log.failure("battery", &"boom", 0));
        log.success("battery");
        assert!(log.failure("battery", &"boom", 1));
    }

    #[test]
    fn signals_are_limited_independently() {
        let mut log = FailureLog::new(1000);
        assert!(log.failure("battery", &"boom", 0));
        assert!(log.failure("energy", &"boom", 1));
    }
}
