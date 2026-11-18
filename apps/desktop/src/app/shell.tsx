import { Link, Outlet } from "@tanstack/react-router";
import { Search } from "lucide-react";
import { useCallback, useState } from "react";
import { AgentStatus } from "@/features/agent-status/agent-status.tsx";
import { CommandPalette } from "./command-palette.tsx";
import { SECTIONS } from "./sections.ts";
import { useShortcuts } from "./use-shortcuts.ts";

/** The frame every screen lives in: sidebar navigation, agent status, content. */
export function Shell() {
  const [paletteOpen, setPaletteOpen] = useState(false);
  const togglePalette = useCallback(() => setPaletteOpen((open) => !open), []);
  useShortcuts(togglePalette);

  return (
    <div className="flex h-full">
      <aside className="flex w-48 shrink-0 flex-col border-r bg-surface-1">
        <button
          type="button"
          onClick={() => setPaletteOpen(true)}
          className="m-2 flex h-7 items-center gap-2 rounded-md border bg-bg px-2 text-text-muted hover:text-text"
        >
          <Search aria-hidden="true" className="size-3.5" />
          <span className="flex-1 text-left">Search</span>
          <kbd className="font-mono text-xs">⌘K</kbd>
        </button>
        <nav aria-label="Sections" className="flex flex-1 flex-col gap-0.5 px-2">
          {SECTIONS.map((section, index) => (
            <Link
              key={section.path}
              to={section.path}
              activeOptions={{ exact: section.path === "/", includeSearch: false }}
              activeProps={{ "aria-current": "page" }}
              className="flex h-7 items-center gap-2 rounded-md px-2 text-text-muted hover:bg-surface-2 hover:text-text aria-[current=page]:bg-surface-3 aria-[current=page]:font-medium aria-[current=page]:text-text"
            >
              <section.icon aria-hidden="true" className="size-3.5" />
              <span className="flex-1">{section.label}</span>
              <span aria-hidden="true" className="font-mono text-text-muted text-xs">
                ⌘{index + 1}
              </span>
            </Link>
          ))}
        </nav>
        <div className="border-t">
          <AgentStatus />
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <Outlet />
      </main>
      <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
    </div>
  );
}
