//! Energy impact per process from `top`. It needs two samples to produce a
//! delta, so one call takes about a second; it only runs on the slow cadence.

use std::collections::HashMap;
use std::process::Command;

use super::sources::{EnergySource, SourceError, SourceResult};

/// Only the heaviest processes are listed: the rest are noise for this score.
const TOP_PROCESSES: &str = "30";

pub struct TopEnergy;

impl EnergySource for TopEnergy {
    fn read(&mut self) -> SourceResult<HashMap<u32, f64>> {
        let output = Command::new("top")
            .args([
                "-l",
                "2",
                "-s",
                "1",
                "-n",
                TOP_PROCESSES,
                "-o",
                "power",
                "-stats",
                "pid,power",
            ])
            .output()
            .map_err(|e| SourceError(format!("top: {e}")))?;
        if !output.status.success() {
            return Err(SourceError(format!("top exited with {}", output.status)));
        }
        Ok(parse_top(&String::from_utf8_lossy(&output.stdout)))
    }
}

/// Parses the last `PID POWER` table; the first sample of `top -l 2` has no delta.
pub fn parse_top(output: &str) -> HashMap<u32, f64> {
    let mut rows = HashMap::new();
    for line in output.lines() {
        let mut fields = line.split_whitespace();
        let (Some(first), Some(second)) = (fields.next(), fields.next()) else {
            continue;
        };
        if first == "PID" {
            rows.clear();
        } else if let (Ok(pid), Ok(power)) = (first.parse::<u32>(), second.parse::<f64>())
            && fields.next().is_none()
        {
            rows.insert(pid, power);
        }
    }
    rows
}

#[cfg(test)]
mod tests {
    use super::*;

    const TWO_SAMPLES: &str = "\
Processes: 600 total, 3 running, 597 sleeping, 3000 threads
Load Avg: 2.1, 2.0, 1.9
PID    POWER
391    0.0
5586   0.0
948    0.0

Processes: 600 total, 3 running, 597 sleeping, 3000 threads
Load Avg: 2.1, 2.0, 1.9
MemRegions: 0 total, 0B resident, 135M private, 2351M shared.
PhysMem: 15G used (2429M wired, 5219M compressor), 235M unused.
VM: 323T vsize, 5206M framework vsize, 1698899(16) swapins, 2944840(0) swapouts.

PID    POWER
391    21.9 
5586   15.6 
948    12.2 
62445  7.9  
";

    #[test]
    fn only_the_last_table_counts() {
        let parsed = parse_top(TWO_SAMPLES);
        assert_eq!(parsed.len(), 4);
        assert_eq!(parsed.get(&391), Some(&21.9));
        assert_eq!(parsed.get(&62445), Some(&7.9));
    }

    #[test]
    fn lines_that_are_not_rows_are_ignored() {
        let parsed = parse_top("PID POWER\nnot a row\n12 abc\n13 4.5\n");
        assert_eq!(parsed, HashMap::from([(13, 4.5)]));
    }

    #[test]
    fn empty_output_gives_no_readings() {
        assert!(parse_top("").is_empty());
    }

    #[test]
    #[ignore = "reads the real machine"]
    fn real_top_prints_plausible_values() {
        let readings = TopEnergy.read().unwrap_or_else(|e| panic!("{e}"));
        println!("energy readings: {readings:?}");
        assert!(!readings.is_empty());
    }
}
