//! Battery, power source and thermal state from `pmset`.

use std::process::Command;

use super::sources::{PowerReading, PowerSource, SourceError, SourceResult};

pub struct PmsetPower;

impl PowerSource for PmsetPower {
    fn read(&mut self) -> SourceResult<PowerReading> {
        let batt = run_pmset("batt")?;
        let (battery_pct, on_ac) = parse_batt(&batt);
        // Thermal info is optional: a failure there must not lose the battery.
        let thermal_state = run_pmset("therm").ok().map(|out| parse_therm(&out));
        Ok(PowerReading {
            battery_pct,
            on_ac,
            thermal_state,
        })
    }
}

fn run_pmset(topic: &str) -> SourceResult<String> {
    let output = Command::new("pmset")
        .args(["-g", topic])
        .output()
        .map_err(|e| SourceError(format!("pmset -g {topic}: {e}")))?;
    if !output.status.success() {
        return Err(SourceError(format!(
            "pmset -g {topic} exited with {}",
            output.status
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// `(battery percent, on AC)`. A desktop Mac has no battery line at all.
pub fn parse_batt(output: &str) -> (Option<f64>, Option<bool>) {
    let on_ac = output.lines().find_map(|line| {
        let source = line.strip_prefix("Now drawing from '")?;
        Some(source.starts_with("AC Power"))
    });
    let battery_pct = output
        .lines()
        .filter(|line| line.contains("InternalBattery"))
        .find_map(|line| {
            let end = line.find('%')?;
            let digits: String = line[..end]
                .chars()
                .rev()
                .take_while(char::is_ascii_digit)
                .collect::<Vec<_>>()
                .into_iter()
                .rev()
                .collect();
            digits.parse().ok()
        });
    (battery_pct, on_ac)
}

/// 0 nominal, 1 fair, 2 serious, 3 critical, from the CPU speed limit that
/// `pmset -g therm` reports once macOS starts throttling.
pub fn parse_therm(output: &str) -> u8 {
    let limit = |key: &str| -> Option<u32> {
        output.lines().find_map(|line| {
            let (name, value) = line.split_once('=')?;
            (name.trim() == key).then(|| value.trim().parse().ok())?
        })
    };
    let lowest = [limit("CPU_Speed_Limit"), limit("CPU_Scheduler_Limit")]
        .into_iter()
        .flatten()
        .min();
    match lowest {
        None | Some(100..) => 0,
        Some(75..=99) => 1,
        Some(50..=74) => 2,
        Some(_) => 3,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const LAPTOP_CHARGING: &str = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=21758051)\t95%; charging; 0:34 remaining present: true\n";
    const LAPTOP_ON_BATTERY: &str = "Now drawing from 'Battery Power'\n -InternalBattery-0 (id=21758051)\t83%; discharging; 5:12 remaining present: true\n";
    const FULL_ON_AC: &str = "Now drawing from 'AC Power'\n -InternalBattery-0 (id=21758051)\t100%; charged; 0:00 remaining present: true\n";
    const DESKTOP: &str = "Now drawing from 'AC Power'\n";
    const THERM_NOMINAL: &str = "Note: No thermal warning level has been recorded\nNote: No performance warning level has been recorded\nNote: No CPU power status has been recorded\n";
    const THERM_THROTTLED: &str =
        "CPU_Scheduler_Limit\t= 100\nCPU_Available_CPUs\t= 8\nCPU_Speed_Limit \t= 60\n";

    #[test]
    fn parses_a_charging_laptop() {
        assert_eq!(parse_batt(LAPTOP_CHARGING), (Some(95.0), Some(true)));
        assert_eq!(parse_batt(FULL_ON_AC), (Some(100.0), Some(true)));
    }

    #[test]
    fn parses_a_laptop_on_battery() {
        assert_eq!(parse_batt(LAPTOP_ON_BATTERY), (Some(83.0), Some(false)));
    }

    #[test]
    fn a_desktop_has_no_battery_but_is_on_ac() {
        assert_eq!(parse_batt(DESKTOP), (None, Some(true)));
    }

    #[test]
    fn garbage_yields_empty_fields_instead_of_errors() {
        assert_eq!(parse_batt(""), (None, None));
        assert_eq!(parse_batt("pmset: something unexpected"), (None, None));
    }

    #[test]
    fn thermal_state_maps_from_the_speed_limit() {
        assert_eq!(parse_therm(THERM_NOMINAL), 0);
        assert_eq!(parse_therm(THERM_THROTTLED), 2);
        assert_eq!(parse_therm("CPU_Speed_Limit = 100"), 0);
        assert_eq!(parse_therm("CPU_Speed_Limit = 80"), 1);
        assert_eq!(parse_therm("CPU_Speed_Limit = 30"), 3);
    }

    #[test]
    #[ignore = "reads the real machine"]
    fn real_pmset_prints_plausible_values() {
        let reading = PmsetPower.read().unwrap_or_else(|e| panic!("{e}"));
        println!("power: {reading:?}");
        assert!(reading.on_ac.is_some());
    }
}
