import { CircleAlert, CircleCheck, Inbox, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton.tsx";
import type { Severity } from "@/lib/metrics.ts";
import { cn } from "@/lib/utils.ts";

interface StateProps {
  readonly title: string;
  readonly children?: ReactNode;
  readonly className?: string;
}

/** Nothing to show yet, or a section whose feature has not arrived. */
export function EmptyState({ title, children, className }: StateProps) {
  return (
    <div
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 px-6 py-8 text-center",
        className,
      )}
    >
      <Inbox aria-hidden="true" className="size-5 text-text-muted" />
      <p className="font-medium">{title}</p>
      {children === undefined ? null : <div className="max-w-md text-text-muted">{children}</div>}
    </div>
  );
}

export function ErrorState({ title, children, className }: StateProps) {
  return (
    <div
      role="alert"
      className={cn(
        "flex flex-col items-center justify-center gap-1.5 px-6 py-8 text-center",
        className,
      )}
    >
      <TriangleAlert aria-hidden="true" className="size-5 text-crit" />
      <p className="font-medium">{title}</p>
      {children === undefined ? null : <div className="max-w-md text-text-muted">{children}</div>}
    </div>
  );
}

export function LoadingState({ label, className }: { label: string; className?: string }) {
  return (
    <div role="status" aria-label={label} className={cn("flex flex-col gap-2 p-3", className)}>
      <Skeleton className="h-4 w-1/3" />
      <Skeleton className="h-4 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
    </div>
  );
}

const SEVERITY = {
  ok: { icon: CircleCheck, tone: "text-ok" },
  warn: { icon: CircleAlert, tone: "text-warn" },
  crit: { icon: TriangleAlert, tone: "text-crit" },
} as const;

/** A state shown by icon shape and text, with color only as reinforcement. */
export function SeverityLabel({ level, children }: { level: Severity; children: ReactNode }) {
  const { icon: Icon, tone } = SEVERITY[level];
  return (
    <span className="inline-flex items-center gap-1.5" data-severity={level}>
      <Icon aria-hidden="true" className={cn("size-3.5", tone)} />
      {children}
    </span>
  );
}
