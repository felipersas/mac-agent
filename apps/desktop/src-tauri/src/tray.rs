//! Menu bar item: a glyph that reflects system load by shape (never by color
//! alone), the current top consumers, and entries to open the window, pause
//! collection and quit.

use std::time::Duration;

use tauri::image::Image;
use tauri::menu::{MenuBuilder, MenuItem};
use tauri::tray::{TrayIcon, TrayIconBuilder};
use tauri::{AppHandle, Manager, Wry};

use crate::commands::MetricsState;
use crate::store::types::{LiveSnapshot, TopEntry};

const REFRESH: Duration = Duration::from_secs(10);
const CONSUMER_SLOTS: usize = 3;
/// Pixel size of the glyph; macOS scales it to the menu bar height.
const GLYPH_SIZE: u32 = 44;

const OPEN_ID: &str = "open";
const PAUSE_ID: &str = "pause";
const QUIT_ID: &str = "quit";

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Level {
    Idle,
    Busy,
    Critical,
}

/// Overall system state from the latest sample. Unknown values never raise it.
pub fn level(snapshot: Option<&LiveSnapshot>) -> Level {
    let Some(s) = snapshot else {
        return Level::Idle;
    };
    let cpu = s.cpu_pct.unwrap_or(0.0);
    let pressure = s.mem_pressure.unwrap_or(0);
    let thermal = s.thermal_state.unwrap_or(0);
    if pressure >= 2 || thermal >= 2 || cpu >= 90.0 {
        Level::Critical
    } else if pressure == 1 || thermal == 1 || cpu >= 60.0 {
        Level::Busy
    } else {
        Level::Idle
    }
}

/// Whether the point (x, y), both in -1..=1 with y growing downward, is inked.
fn inked(level: Level, x: f32, y: f32) -> bool {
    let radius = (x * x + y * y).sqrt();
    match level {
        // A ring.
        Level::Idle => (0.55..=0.85).contains(&radius),
        // A filled disc.
        Level::Busy => radius <= 0.85,
        // A filled triangle, apex up.
        Level::Critical => y <= 0.8 && y >= -0.9 + x.abs() * (1.7 / 0.9),
    }
}

/// RGBA pixels of the glyph: black with anti-aliased alpha, as macOS expects
/// from a template image.
pub fn glyph_rgba(level: Level, size: u32) -> Vec<u8> {
    const SUB: u32 = 4;
    let mut pixels = Vec::with_capacity((size * size * 4) as usize);
    let step = 2.0 / (size * SUB) as f32;
    for py in 0..size {
        for px in 0..size {
            let mut hits = 0;
            for sy in 0..SUB {
                for sx in 0..SUB {
                    let x = -1.0 + ((px * SUB + sx) as f32 + 0.5) * step;
                    let y = -1.0 + ((py * SUB + sy) as f32 + 0.5) * step;
                    if inked(level, x, y) {
                        hits += 1;
                    }
                }
            }
            let alpha = (hits * 255 / (SUB * SUB)) as u8;
            pixels.extend_from_slice(&[0, 0, 0, alpha]);
        }
    }
    pixels
}

fn glyph(level: Level) -> Image<'static> {
    Image::new_owned(glyph_rgba(level, GLYPH_SIZE), GLYPH_SIZE, GLYPH_SIZE)
}

/// Text of one consumer line, e.g. `Google Chrome  ·  42% CPU`.
pub fn consumer_label(entry: Option<&TopEntry>) -> String {
    match entry {
        Some(entry) => format!("{}  ·  {:.0}% CPU", entry.name, entry.avg),
        None => "—".to_string(),
    }
}

pub fn pause_label(paused: bool) -> &'static str {
    if paused {
        "Resume Collection"
    } else {
        "Pause Collection"
    }
}

struct TrayItems {
    tray: TrayIcon<Wry>,
    consumers: Vec<MenuItem<Wry>>,
    pause: MenuItem<Wry>,
}

/// Builds the menu bar item and starts refreshing it. `open` shows the main window.
pub fn install(app: &AppHandle, open: fn(&AppHandle)) -> tauri::Result<()> {
    let paused = app.state::<MetricsState>().collector.is_paused();
    let open_item = MenuItem::with_id(app, OPEN_ID, "Open Mac Agent", true, None::<&str>)?;
    let heading = MenuItem::new(app, "Top Consumers", false, None::<&str>)?;
    let consumers = (0..CONSUMER_SLOTS)
        .map(|_| MenuItem::new(app, consumer_label(None), false, None::<&str>))
        .collect::<tauri::Result<Vec<_>>>()?;
    let pause = MenuItem::with_id(app, PAUSE_ID, pause_label(paused), true, None::<&str>)?;
    let quit = MenuItem::with_id(app, QUIT_ID, "Quit Mac Agent", true, Some("CmdOrCtrl+Q"))?;

    let mut menu = MenuBuilder::new(app)
        .item(&open_item)
        .separator()
        .item(&heading);
    for item in &consumers {
        menu = menu.item(item);
    }
    let menu = menu
        .separator()
        .item(&pause)
        .separator()
        .item(&quit)
        .build()?;

    let pause_for_events = pause.clone();
    let tray = TrayIconBuilder::with_id("main")
        .icon(glyph(Level::Idle))
        .icon_as_template(true)
        .tooltip("Mac Agent")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(move |app, event| match event.id().as_ref() {
            OPEN_ID => open(app),
            QUIT_ID => app.exit(0),
            PAUSE_ID => {
                let collector = app.state::<MetricsState>().collector.clone();
                let item = pause_for_events.clone();
                tauri::async_runtime::spawn(async move {
                    let target = !collector.is_paused();
                    match collector.set_paused(target).await {
                        Ok(()) => {
                            let _ = item.set_text(pause_label(target));
                        }
                        Err(error) => tracing::warn!(%error, "failed to toggle collection"),
                    }
                });
            }
            _ => {}
        })
        .build(app)?;

    let items = TrayItems {
        tray,
        consumers,
        pause,
    };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut shown = Level::Idle;
        loop {
            refresh(&app, &items, &mut shown).await;
            tokio::time::sleep(REFRESH).await;
        }
    });
    Ok(())
}

async fn refresh(app: &AppHandle, items: &TrayItems, shown: &mut Level) {
    let metrics = app.state::<MetricsState>();
    let snapshot = metrics.live().await.ok().flatten();
    let top = metrics
        .top_now(CONSUMER_SLOTS as u32)
        .await
        .unwrap_or_default();

    for (slot, item) in items.consumers.iter().enumerate() {
        let _ = item.set_text(consumer_label(top.get(slot)));
    }
    let _ = items
        .pause
        .set_text(pause_label(metrics.collector.is_paused()));

    let current = level(snapshot.as_ref());
    if current != *shown {
        // Replacing the icon drops the template flag, so set it again.
        if items.tray.set_icon(Some(glyph(current))).is_ok() {
            let _ = items.tray.set_icon_as_template(true);
            *shown = current;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn snapshot(cpu: f64, pressure: u8, thermal: u8) -> LiveSnapshot {
        LiveSnapshot {
            ts: 0.0,
            cpu_pct: Some(cpu),
            mem_used: None,
            mem_total: 0.0,
            mem_pressure: Some(pressure),
            swap_used: None,
            load1: None,
            disk_free: None,
            battery_pct: None,
            on_ac: None,
            thermal_state: Some(thermal),
        }
    }

    #[test]
    fn level_follows_cpu_memory_pressure_and_heat() {
        assert_eq!(level(None), Level::Idle);
        assert_eq!(level(Some(&snapshot(12.0, 0, 0))), Level::Idle);
        assert_eq!(level(Some(&snapshot(65.0, 0, 0))), Level::Busy);
        assert_eq!(level(Some(&snapshot(5.0, 1, 0))), Level::Busy);
        assert_eq!(level(Some(&snapshot(95.0, 0, 0))), Level::Critical);
        assert_eq!(level(Some(&snapshot(5.0, 2, 0))), Level::Critical);
        assert_eq!(level(Some(&snapshot(5.0, 0, 2))), Level::Critical);
    }

    #[test]
    fn glyphs_differ_by_shape_and_carry_no_color() {
        let glyphs: Vec<Vec<u8>> = [Level::Idle, Level::Busy, Level::Critical]
            .into_iter()
            .map(|level| glyph_rgba(level, GLYPH_SIZE))
            .collect();
        for pixels in &glyphs {
            assert_eq!(pixels.len(), (GLYPH_SIZE * GLYPH_SIZE * 4) as usize);
            assert!(
                pixels
                    .chunks(4)
                    .all(|p| p[0] == 0 && p[1] == 0 && p[2] == 0)
            );
        }
        let ink = |pixels: &[u8]| pixels.chunks(4).filter(|p| p[3] > 127).count();
        // Ring, disc and triangle cover clearly different areas.
        let (ring, disc, triangle) = (ink(&glyphs[0]), ink(&glyphs[1]), ink(&glyphs[2]));
        assert!(ring * 10 < disc * 7, "ring {ring} vs disc {disc}");
        assert!(triangle * 10 < disc * 9 && triangle != ring);
        // The ring is hollow; the others are not.
        let centre = ((GLYPH_SIZE / 2) * GLYPH_SIZE + GLYPH_SIZE / 2) as usize * 4 + 3;
        assert_eq!(glyphs[0][centre], 0);
        assert_eq!(glyphs[1][centre], 255);
    }

    #[test]
    fn labels_are_readable() {
        let entry = TopEntry {
            identity_id: None,
            name: "Google Chrome".into(),
            app_group: Some("Google Chrome".into()),
            avg: 41.6,
            max: None,
            share: 0.5,
        };
        assert_eq!(consumer_label(Some(&entry)), "Google Chrome  ·  42% CPU");
        assert_eq!(consumer_label(None), "—");
        assert_eq!(pause_label(true), "Resume Collection");
    }
}
