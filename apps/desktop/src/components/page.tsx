import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";

/** A screen: title row with optional controls, then scrollable content. */
export function Page(props: {
  title: string;
  actions?: ReactNode;
  children: ReactNode;
  /** The content manages its own padding and scrolling. */
  flush?: boolean;
}) {
  return (
    <div className="flex h-full flex-col">
      <header className="flex h-11 shrink-0 items-center justify-between gap-3 border-b px-4">
        <h1 className="font-semibold text-base">{props.title}</h1>
        {props.actions}
      </header>
      <div className={cn("min-h-0 flex-1", props.flush === true ? "" : "overflow-y-auto p-4")}>
        {props.children}
      </div>
    </div>
  );
}

/** A bordered block with a small heading. */
export function Panel(props: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn("rounded-md border bg-surface-1", props.className)}>
      <header className="flex h-8 items-center justify-between gap-2 border-b px-3">
        <h2 className="font-medium text-text-muted text-xs uppercase tracking-wide">
          {props.title}
        </h2>
        {props.aside}
      </header>
      {props.children}
    </section>
  );
}

/** A horizontal meter; `fraction` is 0..1. */
export function Meter({ fraction, className }: { fraction: number; className?: string }) {
  const width = `${Math.round(Math.min(1, Math.max(0, fraction)) * 100)}%`;
  return (
    <div
      aria-hidden="true"
      className={cn("h-1 overflow-hidden rounded-sm bg-surface-3", className)}
    >
      <div className="h-full rounded-sm bg-brand" style={{ width }} />
    </div>
  );
}
