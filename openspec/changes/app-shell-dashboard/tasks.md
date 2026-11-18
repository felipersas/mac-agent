# Tasks

## 1. Design system

- [ ] 1.1 Install Tailwind and shadcn/ui; create `tokens.css` with dark and light values and map them in the Tailwind theme; verify a token change recolors a sample page in both themes
- [ ] 1.2 Add fonts, base type scale, tabular numerals and density defaults; verify against a reference table screenshot in the PR
- [x] 1.3 Add shadcn primitives needed now (button, tooltip, dropdown, dialog, tabs, table, scroll-area, command, toggle-group, skeleton); verify they render from tokens with no raw hex
- [x] 1.4 Choose and contrast-check the 8-color chart palette and semantic colors for both themes; verify with an automated contrast test over token pairs
- [x] 1.5 Add a CI check that fails on raw hex colors under `src/features`; verify it fails on a planted violation

## 2. Shell

- [x] 2.1 Add TanStack Router with the six routes and the sidebar layout; verify navigation and current-section indicator by component tests
- [x] 2.2 Add placeholder empty states for Chat, Reports and Actions; verify each renders
- [x] 2.3 Implement theme switching (dark, light, system) persisted locally; verify by test that the choice survives reload
- [x] 2.4 Implement the command palette and global shortcuts (palette, section jumps, range presets); verify palette search navigates by test
- [x] 2.5 Add the agent status indicator to the shell from the sidecar state event; verify all four states render
- [x] 2.6 Add `lib/ipc` wrapper and `lib/format` with unit tests for bytes, percent, duration and local time

## 3. Menu bar and window lifecycle

- [ ] 3.1 Add the tray icon with three template glyphs and a native menu (Open, top consumers, Pause/Resume, Quit); verify manually on macOS light and dark menu bars
- [ ] 3.2 Refresh tray consumers and glyph from the collector every 10s; verify with a CPU stress command that the glyph changes
- [ ] 3.3 Hide on close and keep collecting; quit only from Quit; verify samples continue with the window closed

## 4. Charts

- [x] 4.1 Implement `chart-theme.ts` building the ECharts theme from computed tokens and rebuilding on theme change; verify by unit test over a fake style source
- [x] 4.2 Implement `<TimeSeriesChart>` with avg line, max band, gap areas, brush and tooltip; verify by component test with 2000-point fixtures
- [x] 4.3 Implement chart synchronization (shared range and hover) across instances; verify with a two-chart test
- [ ] 4.4 Add a performance check rendering six 2000-point charts; verify interaction stays above 50 fps in a manual profile recorded in the PR

## 5. Overview

- [x] 5.1 Implement live gauges with visibility-aware polling; verify polling stops when hidden by test with fake timers
- [x] 5.2 Implement the top consumers table with app/process expansion and CPU, memory, energy tabs; verify by component test with fixture data
- [x] 5.3 Implement the 24-hour summary chart with sleep gaps; verify with a fixture containing a gap

## 6. History

- [x] 6.1 Implement range presets, custom range and URL search-param persistence; verify the view restores from a URL
- [x] 6.2 Implement the synchronized chart stack (CPU, memory, pressure, energy, thermal, battery); verify brush updates every chart
- [x] 6.3 Implement the per-application breakdown for the selected range and series isolation; verify with fixtures
- [x] 6.4 Implement the login items view with first-seen and "new" marker; verify with fixtures
- [x] 6.5 Implement the disk usage view with delta since previous snapshot and "no access" rows; verify with fixtures
- [x] 6.6 Implement empty, loading and error states for every view; verify each by component test

## 7. Settings and integration

- [x] 7.1 Implement Settings: theme, pause/resume, database size, delete history with confirmation; verify the confirmation gate by test
- [ ] 7.2 Run an accessibility pass: keyboard-only walkthrough, focus rings, reduced motion; record findings and fixes in the PR
- [ ] 7.3 Walk every scenario in both specs on a machine with at least 24 hours of history; note results in the PR and add screenshots to `docs/`
