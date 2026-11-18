import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group.tsx";
import { formatDateTime } from "@/lib/format.ts";
import {
  activePreset,
  MIN_RANGE_MS,
  RANGE_PRESETS,
  type RangePreset,
  type TimeRange,
} from "@/lib/range.ts";
import type { HistorySearch } from "./search.ts";

const INPUT = "h-7 rounded-md border bg-bg px-2 font-mono text-sm";

// `datetime-local` values are local wall-clock text without a zone.
function toLocalInput(ms: number): string {
  const date = new Date(ms);
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${day}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function fromLocalInput(text: string): number {
  return text === "" ? Number.NaN : new Date(text).getTime();
}

function CustomRange(props: { initial: TimeRange; onApply: (from: number, to: number) => void }) {
  const [from, setFrom] = useState(toLocalInput(props.initial.fromMs));
  const [to, setTo] = useState(toLocalInput(props.initial.toMs));
  const fromMs = fromLocalInput(from);
  const toMs = fromLocalInput(to);
  const valid = Number.isFinite(fromMs) && Number.isFinite(toMs) && toMs - fromMs >= MIN_RANGE_MS;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) {
      props.onApply(fromMs, toMs);
    }
  };
  return (
    <form onSubmit={submit} className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-1.5 text-text-muted text-xs">
        From
        <input
          type="datetime-local"
          className={INPUT}
          value={from}
          onChange={(event) => setFrom(event.target.value)}
        />
      </label>
      <label className="flex items-center gap-1.5 text-text-muted text-xs">
        To
        <input
          type="datetime-local"
          className={INPUT}
          value={to}
          onChange={(event) => setTo(event.target.value)}
        />
      </label>
      <Button type="submit" size="xs" variant="outline" className="h-7" disabled={!valid}>
        Apply
      </Button>
      {valid ? null : (
        <span role="status" className="text-text-muted text-xs">
          The end must be at least a minute after the start.
        </span>
      )}
    </form>
  );
}

/** Preset ranges and a custom range; both are written to the URL by the caller. */
export function RangePicker(props: {
  search: HistorySearch;
  range: TimeRange;
  onPreset: (preset: RangePreset) => void;
  onCustom: (from: number, to: number) => void;
}) {
  const active = activePreset(props.search);
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        aria-label="Time range"
        value={active ?? ""}
        onValueChange={(value) => {
          if (value !== "") {
            props.onPreset(value as RangePreset);
          }
        }}
      >
        {RANGE_PRESETS.map((preset) => (
          <ToggleGroupItem
            key={preset.id}
            value={preset.id}
            aria-label={preset.label}
            className="h-7 px-2.5 text-xs"
          >
            {preset.short}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <CustomRange
        key={`${props.search.from ?? ""}-${props.search.to ?? ""}`}
        initial={props.range}
        onApply={props.onCustom}
      />
      <span className="font-mono text-text-muted text-xs tabular-nums">
        {formatDateTime(props.range.fromMs)} – {formatDateTime(props.range.toMs)}
      </span>
    </div>
  );
}
