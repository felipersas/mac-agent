import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { Fragment, type ReactNode, useMemo, useState } from "react";
import { Panel } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/state.tsx";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table.tsx";
import { formatBytes, formatBytesDelta, formatDate } from "@/lib/format.ts";
import { type DiskUsageRecord, errorMessage } from "@/lib/ipc.ts";
import { useDiskUsage } from "./queries.ts";

export interface DiskRow {
  readonly entry: DiskUsageRecord;
  /** Path below the home folder, e.g. `~/Library`. */
  readonly display: string;
  readonly children: readonly DiskRow[];
}

const segments = (path: string) => path.split("/").filter((part) => part !== "");
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Larger first; folders that could not be measured go last. */
function bySize(a: DiskRow, b: DiskRow): number {
  return (b.entry.bytes ?? -1) - (a.entry.bytes ?? -1) || a.display.localeCompare(b.display);
}

/**
 * Nests depth-2 folders under their depth-1 parent and shows paths relative
 * to the home folder, which is the parent of the shallowest entries.
 */
export function buildDiskRows(entries: readonly DiskUsageRecord[]): DiskRow[] {
  const shallowest = Math.min(...entries.map((entry) => segments(entry.path).length));
  const top = entries.find((entry) => segments(entry.path).length === shallowest);
  const home = top === undefined ? "" : parentOf(top.path);
  const rows = new Map<string, { entry: DiskUsageRecord; children: DiskRow[] }>();
  const display = (path: string) => (home === "" ? path : `~${path.slice(home.length)}`);
  for (const entry of entries) {
    if (segments(entry.path).length === shallowest) {
      rows.set(entry.path, { entry, children: [] });
    }
  }
  const orphans: DiskRow[] = [];
  for (const entry of entries) {
    if (segments(entry.path).length === shallowest) {
      continue;
    }
    const row = { entry, display: display(entry.path), children: [] };
    const parent = rows.get(parentOf(entry.path));
    if (parent === undefined) {
      orphans.push(row);
    } else {
      parent.children.push(row);
    }
  }
  const parents = [...rows.values()].map(({ entry, children }) => ({
    entry,
    display: display(entry.path),
    children: children.sort(bySize),
  }));
  return [...parents, ...orphans].sort(bySize);
}

function Size({ entry }: { entry: DiskUsageRecord }) {
  if (entry.noAccess) {
    return (
      <span
        className="inline-flex items-center gap-1 text-text-muted"
        title="macOS needs your permission before this folder can be measured."
      >
        <Lock aria-hidden="true" className="size-3" />
        No access
      </span>
    );
  }
  return <>{formatBytes(entry.bytes)}</>;
}

function Change({ entry }: { entry: DiskUsageRecord }) {
  if (entry.noAccess || entry.bytes === null || entry.previousBytes === null) {
    return <span className="text-text-muted">–</span>;
  }
  return <>{formatBytesDelta(entry.bytes - entry.previousBytes)}</>;
}

function DiskTable({ rows }: { rows: readonly DiskRow[] }) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const toggle = (path: string) =>
    setExpanded((current) => {
      const next = new Set(current);
      if (!next.delete(path)) {
        next.add(path);
      }
      return next;
    });
  const cells = (row: DiskRow, label: ReactNode) => (
    <>
      <TableCell className="py-0 font-mono text-xs">{label}</TableCell>
      <TableCell className="py-0 text-right font-mono tabular-nums">
        <Size entry={row.entry} />
      </TableCell>
      <TableCell className="py-0 text-right font-mono tabular-nums">
        <Change entry={row.entry} />
      </TableCell>
    </>
  );
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead className="h-7">Folder</TableHead>
          <TableHead className="h-7 text-right">Size</TableHead>
          <TableHead className="h-7 text-right">Change</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((row) => {
          const path = row.entry.path;
          const open = expanded.has(path);
          return (
            <Fragment key={path}>
              <TableRow className="h-7">
                {cells(
                  row,
                  row.children.length > 0 ? (
                    <button
                      type="button"
                      aria-expanded={open}
                      aria-label={`${open ? "Collapse" : "Expand"} ${row.display}`}
                      onClick={() => toggle(path)}
                      className="flex items-center gap-1.5 rounded-sm"
                    >
                      {open ? (
                        <ChevronDown aria-hidden="true" className="size-3.5" />
                      ) : (
                        <ChevronRight aria-hidden="true" className="size-3.5" />
                      )}
                      {row.display}
                    </button>
                  ) : (
                    <span className="pl-5">{row.display}</span>
                  ),
                )}
              </TableRow>
              {open
                ? row.children.map((child) => (
                    <TableRow key={child.entry.path} className="h-7 bg-surface-2">
                      {cells(child, <span className="pl-9">{child.display}</span>)}
                    </TableRow>
                  ))
                : null}
            </Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}

/** Disk use by folder with the change since the previous snapshot. */
export function DiskUsage() {
  const disk = useDiskUsage();
  const rows = useMemo(
    () => (disk.data === undefined ? [] : buildDiskRows(disk.data.entries)),
    [disk.data],
  );
  let body: ReactNode;
  if (disk.isPending) {
    body = <LoadingState label="Loading disk usage" />;
  } else if (disk.isError) {
    body = <ErrorState title="Could not load disk usage">{errorMessage(disk.error)}</ErrorState>;
  } else if (rows.length === 0) {
    body = (
      <EmptyState title="No disk snapshot yet">
        Disk usage is measured about once a day. The first snapshot can take a few minutes after the
        app starts.
      </EmptyState>
    );
  } else {
    body = <DiskTable rows={rows} />;
  }
  const previous = disk.data?.previousTs;
  return (
    <Panel
      title="Disk usage by folder"
      aside={
        <span className="text-text-muted text-xs">
          {previous === null || previous === undefined
            ? "No earlier snapshot to compare with"
            : `Change since ${formatDate(previous)}`}
        </span>
      }
    >
      {body}
    </Panel>
  );
}
