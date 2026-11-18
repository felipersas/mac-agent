import { useNavigate } from "@tanstack/react-router";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command.tsx";
import { RANGE_PRESETS } from "@/lib/range.ts";
import { type ThemeChoice, useThemeStore } from "@/lib/theme.ts";
import { SECTIONS } from "./sections.ts";

const THEMES: { choice: ThemeChoice; label: string }[] = [
  { choice: "dark", label: "Dark" },
  { choice: "light", label: "Light" },
  { choice: "system", label: "Follow system" },
];

/** Every navigation target and action, searchable from the keyboard. */
export function CommandPalette(props: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const navigate = useNavigate();
  const setTheme = useThemeStore((state) => state.setChoice);
  const run = (action: () => void) => () => {
    props.onOpenChange(false);
    action();
  };
  return (
    <CommandDialog
      open={props.open}
      onOpenChange={props.onOpenChange}
      title="Command palette"
      description="Search for a section or an action"
    >
      <CommandInput placeholder="Go to or do…" />
      <CommandList>
        <CommandEmpty>No matching command.</CommandEmpty>
        <CommandGroup heading="Go to">
          {SECTIONS.map((section) => (
            <CommandItem
              key={section.path}
              value={section.label}
              onSelect={run(() => void navigate({ to: section.path }))}
            >
              <section.icon aria-hidden="true" />
              {section.label}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="History range">
          {RANGE_PRESETS.map((preset) => (
            <CommandItem
              key={preset.id}
              value={`Range ${preset.label}`}
              onSelect={run(() => void navigate({ to: "/history", search: { preset: preset.id } }))}
            >
              {preset.label}
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandGroup heading="Theme">
          {THEMES.map((theme) => (
            <CommandItem
              key={theme.choice}
              value={`Theme ${theme.label}`}
              onSelect={run(() => setTheme(theme.choice))}
            >
              Theme: {theme.label}
            </CommandItem>
          ))}
        </CommandGroup>
      </CommandList>
    </CommandDialog>
  );
}
