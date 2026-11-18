# Spec Delta

## Purpose

Defines the application frame every screen lives in: window and menu bar behavior,
navigation, theming, keyboard access and accessibility guarantees.

## ADDED Requirements

### Requirement: Primary navigation
The main window SHALL provide persistent navigation to Overview, History, Chat, Reports,
Actions and Settings, and SHALL indicate the current section.

#### Scenario: Switching sections
- **WHEN** the user selects History in the navigation
- **THEN** the History view is shown and marked as current

#### Scenario: Section not yet available
- **WHEN** the user opens a section whose feature is not installed yet
- **THEN** an explanatory empty state is shown instead of an error

### Requirement: Menu bar presence
The app SHALL show a menu bar item whose glyph reflects overall system state, and whose
menu shows the current top consumers and entries to open the window, pause collection and
quit.

#### Scenario: Opening from the menu bar
- **WHEN** the user chooses "Open" from the menu bar item
- **THEN** the main window appears focused on its last visited section

#### Scenario: System under load
- **WHEN** system CPU or memory pressure is high
- **THEN** the menu bar glyph changes to a state distinguishable without relying on color

### Requirement: Background operation
Closing the main window SHALL keep the app and collection running in the menu bar; only an
explicit Quit SHALL stop them.

#### Scenario: Window closed
- **WHEN** the user closes the main window
- **THEN** the menu bar item remains and samples continue to be recorded

### Requirement: Theme
The app SHALL offer dark, light and follow-system themes, default to dark, and persist the
choice.

#### Scenario: Theme persists
- **WHEN** the user selects the light theme and restarts the app
- **THEN** the app opens in the light theme

### Requirement: Keyboard operation
Every action available in the main window SHALL be reachable by keyboard, including a
command palette listing navigation targets and actions.

#### Scenario: Command palette navigation
- **WHEN** the user opens the command palette and types "hist"
- **THEN** History is offered and Enter navigates to it

#### Scenario: Focus visibility
- **WHEN** the user moves through controls with the Tab key
- **THEN** the focused control always has a visible focus indicator

### Requirement: Accessibility baseline
Text and essential graphics SHALL meet WCAG AA contrast in both themes, state MUST NOT be
conveyed by color alone, and animations SHALL be reduced when the system requests reduced
motion.

#### Scenario: Reduced motion
- **WHEN** the system "reduce motion" setting is on
- **THEN** chart and navigation transitions are disabled or instantaneous

### Requirement: Agent availability indicator
The shell SHALL show whether the agent is ready, starting, restarting or unavailable in a
consistent location on every screen.

#### Scenario: Agent unavailable
- **WHEN** the agent is unavailable
- **THEN** the indicator shows it and non-agent screens keep working

### Requirement: Basic settings
Settings SHALL let the user change theme, pause or resume collection, see the history
database size, and delete all history after an explicit confirmation.

#### Scenario: Delete history confirmation
- **WHEN** the user chooses to delete history
- **THEN** a confirmation naming what will be deleted is required before anything is removed
