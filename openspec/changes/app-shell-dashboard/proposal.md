# Proposal

## Why

After `metrics-collector` the app records history that nobody can see. A real shell and a
dashboard make the project useful on day one without any LLM, give the agent a place to
live, and fix the visual language before more screens are added.

## What Changes

- Establish the design system: design tokens (color, spacing, type, radius), dark-first
  theme with a light variant, shadcn/ui components themed from the tokens, an ECharts theme
  generated from the same tokens.
- Build the main window: left sidebar navigation (Overview, History, Chat, Reports, Actions,
  Settings), keyboard shortcuts and a command palette. Chat, Reports and Actions are
  placeholders until their changes land.
- Add the menu bar item with a status glyph, current top consumers and quick actions.
- Build **Overview**: live system gauges, top consumers now, and the last 24 hours at a
  glance.
- Build **History**: time-series charts with range selection, brushing, per-app drill-down,
  sleep gaps, login items and disk usage views.
- Add minimal **Settings**: theme, pause collection, database size, delete history.
- Keep the app running in the menu bar when the window is closed.

User-visible outcome: the user can open the app and see what is consuming their Mac now and
over the past days and weeks.

Out of scope: any agent or LLM feature, anomaly highlighting, reports, notifications,
localization (English only).

This change performs no write actions on the user's system other than deleting the app's
own history, and does not touch the safety invariants.

## Capabilities

### New Capabilities
- `app-shell`: window and menu bar behavior, navigation, theming, keyboard access and
  accessibility rules shared by every screen.
- `metrics-dashboard`: the Overview and History views over recorded metrics.

### Modified Capabilities

None.

## Impact

- `apps/desktop/src`: feature folders, design tokens, shared UI primitives.
- `apps/desktop/src-tauri`: tray icon, window lifecycle.
- New dependencies: Tailwind CSS, shadcn/ui (Radix), Apache ECharts, TanStack Query,
  TanStack Router, Zustand, cmdk, lucide icons.
- No data leaves the machine.
