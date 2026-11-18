import { create } from "zustand";
import { persist } from "zustand/middleware";

export type ThemeChoice = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

interface ThemeState {
  readonly choice: ThemeChoice;
  readonly setChoice: (choice: ThemeChoice) => void;
}

/** The user's theme choice, persisted locally. Dark is the default. */
export const useThemeStore = create<ThemeState>()(
  persist((set) => ({ choice: "dark", setChoice: (choice) => set({ choice }) }), {
    name: "mac-agent.theme",
    partialize: (state) => ({ choice: state.choice }),
  }),
);

const SYSTEM_LIGHT = "(prefers-color-scheme: light)";

export function resolveTheme(choice: ThemeChoice, systemPrefersLight: boolean): ResolvedTheme {
  if (choice === "system") {
    return systemPrefersLight ? "light" : "dark";
  }
  return choice;
}

function apply(choice: ThemeChoice): void {
  const resolved = resolveTheme(choice, window.matchMedia(SYSTEM_LIGHT).matches);
  document.documentElement.dataset.theme = resolved;
}

/** Keeps `<html data-theme>` in sync with the choice and the system setting. */
export function installTheme(): () => void {
  apply(useThemeStore.getState().choice);
  const unsubscribe = useThemeStore.subscribe((state) => apply(state.choice));
  const media = window.matchMedia(SYSTEM_LIGHT);
  const onSystemChange = () => apply(useThemeStore.getState().choice);
  media.addEventListener("change", onSystemChange);
  return () => {
    unsubscribe();
    media.removeEventListener("change", onSystemChange);
  };
}
