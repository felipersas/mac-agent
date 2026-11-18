//! Login items and launch agents: launch-agent plists are the guaranteed
//! source; `sfltool dumpbtm` adds Background Task Management items and is
//! best effort (its output is not a stable interface).

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::process::Command;

use super::sources::{LoginItemSource, SourceError, SourceResult};
use crate::store::types::{LoginItem, LoginItemKind};

pub struct LaunchItems {
    dirs: Vec<(PathBuf, LoginItemKind)>,
    use_background_items: bool,
}

impl LaunchItems {
    pub fn system() -> Self {
        let mut dirs = vec![
            (
                PathBuf::from("/Library/LaunchAgents"),
                LoginItemKind::SystemAgent,
            ),
            (
                PathBuf::from("/Library/LaunchDaemons"),
                LoginItemKind::SystemDaemon,
            ),
        ];
        if let Some(home) = std::env::var_os("HOME") {
            dirs.insert(
                0,
                (
                    PathBuf::from(home).join("Library/LaunchAgents"),
                    LoginItemKind::UserAgent,
                ),
            );
        }
        Self {
            dirs,
            use_background_items: true,
        }
    }

    /// Plists only, from the given directories.
    pub fn from_dirs(dirs: Vec<(PathBuf, LoginItemKind)>) -> Self {
        Self {
            dirs,
            use_background_items: false,
        }
    }
}

impl LoginItemSource for LaunchItems {
    fn list(&self) -> SourceResult<Vec<LoginItem>> {
        let mut items = Vec::new();
        for (dir, kind) in &self.dirs {
            items.extend(read_plist_dir(dir, *kind));
        }
        if self.use_background_items {
            match run_dumpbtm() {
                Ok(output) => items.extend(parse_dumpbtm(&output)),
                Err(error) => tracing::debug!(%error, "background items unavailable"),
            }
        }
        let mut seen = HashSet::new();
        items.retain(|item| seen.insert((item.label.clone(), item.path.clone())));
        items.sort_by(|a, b| a.label.cmp(&b.label).then_with(|| a.path.cmp(&b.path)));
        Ok(items)
    }
}

/// A missing or unreadable directory just contributes nothing (e.g. no user
/// agents yet); one broken plist never hides the others.
fn read_plist_dir(dir: &Path, kind: LoginItemKind) -> Vec<LoginItem> {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|ext| ext == "plist"))
        .filter_map(|path| {
            let item = parse_launch_plist(&path, kind);
            if item.is_none() {
                tracing::debug!(path = %path.display(), "skipping unreadable launch plist");
            }
            item
        })
        .collect()
}

pub fn parse_launch_plist(path: &Path, kind: LoginItemKind) -> Option<LoginItem> {
    let value = plist::Value::from_file(path).ok()?;
    let dict = value.as_dictionary()?;
    let label = dict
        .get("Label")
        .and_then(plist::Value::as_string)
        .map(str::to_owned)
        .or_else(|| path.file_stem().map(|s| s.to_string_lossy().into_owned()))?;
    let disabled = dict
        .get("Disabled")
        .and_then(plist::Value::as_boolean)
        .unwrap_or(false);
    Some(LoginItem {
        label,
        path: path.to_string_lossy().into_owned(),
        kind,
        enabled: !disabled,
    })
}

fn run_dumpbtm() -> SourceResult<String> {
    let output = Command::new("sfltool")
        .arg("dumpbtm")
        .output()
        .map_err(|e| SourceError(format!("sfltool: {e}")))?;
    if !output.status.success() {
        return Err(SourceError(format!(
            "sfltool exited with {}",
            output.status
        )));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Background items registered through the modern APIs. Legacy agents and
/// daemons are skipped: their plists are already read directly.
pub fn parse_dumpbtm(output: &str) -> Vec<LoginItem> {
    #[derive(Default)]
    struct Record {
        kind: String,
        disposition: String,
        identifier: String,
        url: String,
    }

    fn finish(record: Record, items: &mut Vec<LoginItem>) {
        let wanted = matches!(
            record.kind.as_str(),
            "app" | "login item" | "agent" | "daemon"
        );
        if !wanted || record.url.is_empty() || record.url == "(null)" {
            return;
        }
        let path = percent_decode(record.url.strip_prefix("file://").unwrap_or(&record.url));
        let label = record
            .identifier
            .split_once('.')
            .filter(|(prefix, _)| prefix.chars().all(|c| c.is_ascii_digit()))
            .map_or(record.identifier.as_str(), |(_, rest)| rest)
            .to_string();
        items.push(LoginItem {
            label,
            path: path.trim_end_matches('/').to_string(),
            kind: LoginItemKind::BackgroundItem,
            enabled: record.disposition.contains("enabled"),
        });
    }

    let mut items = Vec::new();
    let mut current: Option<Record> = None;
    for line in output.lines() {
        let trimmed = line.trim();
        // Record headers look like " #3:"; embedded identifier lists carry text after the colon.
        let is_header = trimmed.starts_with('#')
            && trimmed.ends_with(':')
            && trimmed[1..trimmed.len() - 1]
                .chars()
                .all(|c| c.is_ascii_digit());
        if is_header {
            if let Some(record) = current.take() {
                finish(record, &mut items);
            }
            current = Some(Record::default());
            continue;
        }
        let (Some(record), Some((key, value))) = (current.as_mut(), trimmed.split_once(": "))
        else {
            continue;
        };
        let value = value.trim();
        match key {
            "Type" => record.kind = value.split(" (0x").next().unwrap_or(value).to_string(),
            "Disposition" => record.disposition = value.to_string(),
            "Identifier" => record.identifier = value.to_string(),
            "URL" => record.url = value.to_string(),
            _ => {}
        }
    }
    if let Some(record) = current {
        finish(record, &mut items);
    }
    items
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] == b'%'
            && let Some(byte) = input
                .get(index + 1..index + 3)
                .and_then(|hex| u8::from_str_radix(hex, 16).ok())
        {
            out.push(byte);
            index += 3;
        } else {
            out.push(bytes[index]);
            index += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    const XML_AGENT: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>com.example.updater</string>
<key>RunAtLoad</key><true/>
</dict></plist>"#;
    const XML_DISABLED: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>Label</key><string>com.example.sleepy</string>
<key>Disabled</key><true/>
</dict></plist>"#;
    const XML_NO_LABEL: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict><key>RunAtLoad</key><true/></dict></plist>"#;

    // Trimmed from real `sfltool dumpbtm` output.
    const DUMPBTM: &str = "\
========================
 Records for UID -2 : FFFFEEEE-DDDD-CCCC-BBBB-AAAAFFFFFFFE
========================

 Items:

 #1:
                 UUID: 148C0A67-BC9D-4E43-86FF-17BED2CF4B39
                 Name: Docker
                 Type: developer (0x20)
          Disposition: [disabled, allowed, not notified] (0x2)
           Identifier: Docker
                  URL: (null)
  Embedded Item Identifiers:
    #1: 16.com.docker.vmnetd

 #2:
                 Name: com.docker.vmnetd
                 Type: legacy daemon (0x10010)
          Disposition: [enabled, allowed, notified] (0xb)
           Identifier: 16.com.docker.vmnetd
                  URL: file:///Library/LaunchDaemons/com.docker.vmnetd.plist

 #3:
                 Name: OrbStack
                 Type: app (0x2)
          Disposition: [disabled, allowed, not notified] (0x2)
           Identifier: 2.dev.kdrag0n.MacVirt
                  URL: file:///Applications/OrbStack.app/

 #4:
                 Name: Karabiner Daemons
                 Type: daemon (0x10)
          Disposition: [enabled, allowed, notified] (0xb)
           Identifier: 3.org.pqrs.daemons
                  URL: file:///Library/Application%20Support/org.pqrs/Daemons.app/
";

    fn write_plists(dir: &Path) {
        std::fs::write(dir.join("com.example.updater.plist"), XML_AGENT)
            .unwrap_or_else(|e| panic!("{e}"));
        std::fs::write(dir.join("sleepy.plist"), XML_DISABLED).unwrap_or_else(|e| panic!("{e}"));
        std::fs::write(dir.join("labelless.plist"), XML_NO_LABEL).unwrap_or_else(|e| panic!("{e}"));
        std::fs::write(dir.join("broken.plist"), "not a plist").unwrap_or_else(|e| panic!("{e}"));
        std::fs::write(dir.join("notes.txt"), "ignored").unwrap_or_else(|e| panic!("{e}"));
    }

    #[test]
    fn launch_plists_become_login_items() {
        let dir = tempfile::tempdir().unwrap_or_else(|e| panic!("{e}"));
        write_plists(dir.path());
        let source = LaunchItems::from_dirs(vec![
            (dir.path().to_path_buf(), LoginItemKind::UserAgent),
            (dir.path().join("missing"), LoginItemKind::SystemDaemon),
        ]);
        let items = source.list().unwrap_or_else(|e| panic!("{e}"));
        let summary: Vec<(&str, bool)> = items
            .iter()
            .map(|i| (i.label.as_str(), i.enabled))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("com.example.sleepy", false),
                ("com.example.updater", true),
                ("labelless", true),
            ]
        );
        assert!(items.iter().all(|i| i.kind == LoginItemKind::UserAgent));
    }

    #[test]
    fn background_items_skip_legacy_and_developer_records() {
        let items = parse_dumpbtm(DUMPBTM);
        let summary: Vec<(&str, &str, bool)> = items
            .iter()
            .map(|i| (i.label.as_str(), i.path.as_str(), i.enabled))
            .collect();
        assert_eq!(
            summary,
            vec![
                ("dev.kdrag0n.MacVirt", "/Applications/OrbStack.app", false),
                (
                    "org.pqrs.daemons",
                    "/Library/Application Support/org.pqrs/Daemons.app",
                    true
                ),
            ]
        );
    }

    #[test]
    fn unparseable_btm_output_is_just_empty() {
        assert!(parse_dumpbtm("sfltool: requires root").is_empty());
    }

    #[test]
    #[ignore = "reads the real machine"]
    fn real_login_items_print_plausible_values() {
        let items = LaunchItems::system()
            .list()
            .unwrap_or_else(|e| panic!("{e}"));
        println!("{} login items; first 10:", items.len());
        for item in items.iter().take(10) {
            println!(
                "  {:?} {} {} enabled={}",
                item.kind, item.label, item.path, item.enabled
            );
        }
        assert!(!items.is_empty());
    }
}
