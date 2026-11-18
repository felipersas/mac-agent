import type { ReactNode } from "react";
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
import { formatDate } from "@/lib/format.ts";
import { errorMessage, type LoginItemKind } from "@/lib/ipc.ts";
import { useNow } from "@/lib/use-now.ts";
import { useLoginItems } from "./queries.ts";

const NEW_WINDOW_MS = 7 * 86_400_000;

const KINDS: Record<LoginItemKind, string> = {
  userAgent: "User agent",
  systemAgent: "System agent",
  systemDaemon: "System daemon",
  backgroundItem: "Background item",
};

/** Login items and launch agents; recently added ones carry a "New" marker. */
export function LoginItems() {
  const now = useNow(60_000);
  const items = useLoginItems();

  let body: ReactNode;
  if (items.isPending) {
    body = <LoadingState label="Loading login items" />;
  } else if (items.isError) {
    body = <ErrorState title="Could not load login items">{errorMessage(items.error)}</ErrorState>;
  } else if (items.data.length === 0) {
    body = (
      <EmptyState title="No login items recorded yet">
        Login items and launch agents are listed after the first scan, shortly after the app starts.
      </EmptyState>
    );
  } else {
    body = (
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead className="h-7">Item</TableHead>
            <TableHead className="h-7">Kind</TableHead>
            <TableHead className="h-7">Status</TableHead>
            <TableHead className="h-7">First seen</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.data.map((item) => {
            const recent =
              item.isNew && item.firstSeen !== null && now - item.firstSeen < NEW_WINDOW_MS;
            return (
              <TableRow key={`${item.kind}:${item.path}`} className="h-7">
                <TableCell className="max-w-72 truncate py-0" title={item.path}>
                  {item.label}
                </TableCell>
                <TableCell className="py-0 text-text-muted">{KINDS[item.kind]}</TableCell>
                <TableCell className="py-0">{item.enabled ? "Enabled" : "Disabled"}</TableCell>
                <TableCell className="py-0 font-mono tabular-nums">
                  {item.firstSeen === null ? "–" : formatDate(item.firstSeen)}
                  {recent ? (
                    <span className="ml-2 rounded-sm border border-brand px-1 font-sans text-xs">
                      New
                    </span>
                  ) : null}
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    );
  }
  return <Panel title="Login items and launch agents">{body}</Panel>;
}
