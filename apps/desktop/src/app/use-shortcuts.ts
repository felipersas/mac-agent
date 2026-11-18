import { useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { RANGE_PRESETS } from "@/lib/range.ts";
import { SECTIONS } from "./sections.ts";

/**
 * Global shortcuts: Cmd+K opens the palette, Cmd+1..6 jump to a section and
 * Option+1..4 open History on a range preset.
 */
export function useShortcuts(togglePalette: () => void): void {
  const navigate = useNavigate();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = event.metaKey || event.ctrlKey;
      if (command && event.key.toLowerCase() === "k") {
        event.preventDefault();
        togglePalette();
        return;
      }
      const digit = /^Digit([1-9])$/.exec(event.code)?.[1];
      if (digit === undefined) {
        return;
      }
      const index = Number(digit) - 1;
      const section = command && !event.altKey ? SECTIONS[index] : undefined;
      const preset = event.altKey && !command ? RANGE_PRESETS[index] : undefined;
      if (section !== undefined) {
        event.preventDefault();
        void navigate({ to: section.path });
      } else if (preset !== undefined) {
        event.preventDefault();
        void navigate({ to: "/history", search: { preset: preset.id } });
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [navigate, togglePalette]);
}
