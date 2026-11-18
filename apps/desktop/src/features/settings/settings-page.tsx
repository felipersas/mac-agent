import { type ReactNode, useState } from "react";
import { Page, Panel } from "@/components/page.tsx";
import { ErrorState, LoadingState } from "@/components/state.tsx";
import { Button } from "@/components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { formatBytes, formatDateTime, formatDuration } from "@/lib/format.ts";
import { errorMessage } from "@/lib/ipc.ts";
import { type ThemeChoice, useThemeStore } from "@/lib/theme.ts";
import { ProviderSettings } from "./provider-settings.tsx";
import { useCollectionStatus, useDeleteHistory, useSetPaused } from "./queries.ts";

const THEMES: readonly { choice: ThemeChoice; label: string }[] = [
  { choice: "dark", label: "Dark" },
  { choice: "light", label: "Light" },
  { choice: "system", label: "Follow system" },
];

function Row(props: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-center justify-between gap-4 border-b px-3 py-2 last:border-b-0">
      <div className="flex flex-col">
        <span>{props.label}</span>
        {props.hint === undefined ? null : (
          <span className="text-text-muted text-xs">{props.hint}</span>
        )}
      </div>
      <div className="flex items-center gap-2">{props.children}</div>
    </div>
  );
}

function Appearance() {
  const choice = useThemeStore((state) => state.choice);
  const setChoice = useThemeStore((state) => state.setChoice);
  return (
    <Panel title="Appearance">
      <Row label="Theme" hint="Dark is the default.">
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          aria-label="Theme"
          value={choice}
          onValueChange={(value) => {
            if (value !== "") {
              setChoice(value as ThemeChoice);
            }
          }}
        >
          {THEMES.map((theme) => (
            <ToggleGroupItem key={theme.choice} value={theme.choice} className="h-7 px-2.5 text-xs">
              {theme.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
    </Panel>
  );
}

function DeleteHistory() {
  const [open, setOpen] = useState(false);
  const remove = useDeleteHistory();
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="destructive"
        className="h-7"
        onClick={() => setOpen(true)}
      >
        Delete history…
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete all history?</DialogTitle>
            <DialogDescription>
              This permanently deletes every recorded CPU, memory, energy, thermal and battery
              sample, the per-application usage, and the login-item and disk-usage snapshots stored
              on this Mac. Settings are kept and collection continues afterwards. This cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          {remove.isError ? (
            <p role="alert" className="text-sm">
              Deleting failed: {errorMessage(remove.error)}
            </p>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => remove.mutate(undefined, { onSuccess: () => setOpen(false) })}
            >
              Delete all history
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Collection() {
  const status = useCollectionStatus();
  const setPaused = useSetPaused();
  if (status.isPending) {
    return <LoadingState label="Loading collection status" />;
  }
  if (status.isError) {
    return (
      <ErrorState title="Could not read collection status">{errorMessage(status.error)}</ErrorState>
    );
  }
  const { paused, lastSampleTs, sampleIntervalMs, dbSizeBytes } = status.data;
  return (
    <>
      <Row
        label={paused ? "Collection is paused" : "Collection is running"}
        hint={
          lastSampleTs === null
            ? "No sample recorded yet."
            : `Last sample ${formatDateTime(lastSampleTs)}${
                sampleIntervalMs === null ? "" : `, every ${formatDuration(sampleIntervalMs)}`
              }.`
        }
      >
        <Button
          type="button"
          size="sm"
          variant="outline"
          className="h-7"
          disabled={setPaused.isPending}
          onClick={() => setPaused.mutate(!paused)}
        >
          {paused ? "Resume collection" : "Pause collection"}
        </Button>
      </Row>
      <Row label="History database size" hint="Stored locally on this Mac.">
        <span className="font-mono tabular-nums">{formatBytes(dbSizeBytes)}</span>
        <DeleteHistory />
      </Row>
    </>
  );
}

export function SettingsPage() {
  return (
    <Page title="Settings">
      <div className="flex max-w-3xl flex-col gap-4">
        <Appearance />
        <ProviderSettings />
        <Panel title="Data collection and history">
          <Collection />
        </Panel>
      </div>
    </Page>
  );
}
