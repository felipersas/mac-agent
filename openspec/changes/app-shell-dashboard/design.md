# Design

## Context

Depends on `metrics-collector` read commands. The visual direction is fixed in the project
context: dark-first, dense, Linear/Raycast-inspired. This change sets patterns that every
later screen copies.

## Goals / Non-Goals

**Goals:**
- One token source driving Tailwind, shadcn components and ECharts.
- A feature-folder UI structure where screens never talk to Tauri or the sidecar directly.
- Charts that stay smooth with 2000 points per series and 6 synchronized charts.

**Non-Goals:**
- A component library for reuse outside this app. Storybook. Localization.

## Decisions

**D1. Tokens.** CSS variables in `src/styles/tokens.css` (`--bg`, `--surface-1..3`,
`--border`, `--text`, `--text-muted`, `--accent`, semantic `--ok/--warn/--crit`, a
categorical 8-color chart palette validated for contrast and color-blind separation in both
themes). Tailwind reads them through its theme config. A `chart-theme.ts` reads computed
values at runtime and rebuilds the ECharts theme on theme change. Alternative: hard-coded
Tailwind palette. Rejected: charts and components would drift.

**D2. Typography.** Inter for UI, JetBrains Mono for process names, paths and numbers in
tables; `font-variant-numeric: tabular-nums` globally on metric values. Base size 13px,
row height 28px, 1px borders, 6px radius.

**D3. Structure.**
```
src/app/            router, providers, shell layout
src/features/<name>/  components, hooks, queries.ts, store.ts
src/components/ui/  shadcn primitives
src/lib/            ipc client, format (units, time), chart helpers
```
Features import from `lib` and `components/ui`, never from each other. All Tauri calls go
through `lib/ipc` wrapping the generated bindings; all data access is a TanStack Query hook
in the feature's `queries.ts`.

**D4. Routing.** TanStack Router with file-less route config and typed search params for
range (`?from&to&preset`) so a view is restorable and linkable from the agent later.

**D5. State.** Server data in TanStack Query (live queries `refetchInterval: 5000`, paused
when the window is hidden via the page-visibility focus manager). Zustand only for UI state:
theme, sidebar collapse, selected range, hover timestamp shared across charts.

**D6. Charts.** One `<TimeSeriesChart>` wrapper over ECharts (canvas renderer, tree-shaken
imports) taking `{series, range, gaps, onBrush}`. Synchronization uses ECharts `connect`
plus the shared range in Zustand. Average as line, maximum as a translucent band. Sleep
gaps rendered as `markArea`. Downsampling is done by the Rust query layer; the UI never
decimates.

**D7. Menu bar.** Tauri tray icon with a native menu built in Rust (top 3 consumers from the
collector's last sample, refreshed every 10s). Glyph variants are template images with
distinct shapes (idle, busy, critical). Alternative: custom popover window. Deferred;
native menu is cheaper and more robust.

**D8. Window lifecycle.** Close hides the window; `tauri::RunEvent::ExitRequested` is
prevented unless Quit was chosen. Dock icon stays visible in v1 (accessory mode deferred).

**D9. Formatting.** One `format.ts` with `bytes`, `percent`, `duration`, `time` used
everywhere; unit tests pin rounding rules.

## Data flow

Rust collector → typed commands → `lib/ipc` → TanStack Query hooks → feature components →
`<TimeSeriesChart>`.

## Risks / Trade-offs

- [ECharts bundle size] → import only line, bar, heatmap, grid, tooltip, dataZoom, markArea.
- [Six live charts re-rendering every 5s] → only Overview polls; History refetches on range
  change; charts update with `setOption` merges, not remounts.
- [Design drift as screens are added] → tokens are the only allowed color source, enforced
  by a Biome/grep check for raw hex values in `src/features`.

Privacy and LLM cost: none.

## Open Questions

- Final accent color and app icon; any choice works with the token system.
