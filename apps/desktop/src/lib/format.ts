/** Human-readable units. Every number shown in the UI goes through here. */

const BYTE_UNITS = ["B", "KB", "MB", "GB", "TB"] as const;
const MISSING = "–";

/** Binary units, one decimal below 100: 1,610,612,736 -> "1.5 GB". */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes)) {
    return MISSING;
  }
  let value = Math.abs(bytes);
  let unit = 0;
  while (value >= 1024 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  // Rounding can reach the next unit (1023.97 MB -> "1.0 GB").
  if (unit > 0 && value >= 999.95 && unit < BYTE_UNITS.length - 1) {
    value /= 1024;
    unit += 1;
  }
  const digits = unit === 0 || value >= 99.95 ? 0 : 1;
  const sign = bytes < 0 ? "−" : "";
  return `${sign}${value.toFixed(digits)} ${BYTE_UNITS[unit]}`;
}

/** A change in size with an explicit sign: "+1.2 GB", "−300 MB", "0 B". */
export function formatBytesDelta(delta: number): string {
  return delta > 0 ? `+${formatBytes(delta)}` : formatBytes(delta);
}

/** Percent of 0..100 (or more, for multi-core CPU): one decimal below 10. */
export function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return MISSING;
  }
  const digits = Math.abs(value) < 9.95 ? 1 : 0;
  return `${value.toFixed(digits)}%`;
}

/** A unitless score such as energy impact: one decimal below 10, whole above. */
export function formatScore(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return MISSING;
  }
  return value.toFixed(Math.abs(value) < 9.95 ? 1 : 0);
}

/** The two largest units of a duration: "45s", "3m 20s", "2h 5m", "3d 4h". */
export function formatDuration(ms: number): string {
  const totalSeconds = Math.max(0, Math.round(ms / 1000));
  const days = Math.floor(totalSeconds / 86_400);
  const hours = Math.floor((totalSeconds % 86_400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (days > 0) {
    return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours}h ${minutes}m` : `${hours}h`;
  }
  if (minutes > 0) {
    return seconds > 0 ? `${minutes}m ${seconds}s` : `${minutes}m`;
  }
  return `${seconds}s`;
}

export interface TimeOptions {
  /** Defaults to the user's time zone; tests pin it. */
  readonly timeZone?: string;
  readonly locale?: string;
}

function formatter(options: TimeOptions, parts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return new Intl.DateTimeFormat(options.locale ?? "en-US", {
    ...parts,
    hourCycle: "h23",
    ...(options.timeZone === undefined ? {} : { timeZone: options.timeZone }),
  });
}

/** Local clock time: "14:05". */
export function formatTime(ts: number, options: TimeOptions = {}): string {
  return formatter(options, { hour: "2-digit", minute: "2-digit" }).format(ts);
}

/** Local date and time: "Nov 18, 14:05". */
export function formatDateTime(ts: number, options: TimeOptions = {}): string {
  return formatter(options, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(ts);
}

/** Local date: "Nov 18, 2026". */
export function formatDate(ts: number, options: TimeOptions = {}): string {
  return formatter(options, { month: "short", day: "numeric", year: "numeric" }).format(ts);
}

/** Axis label that fits the visible span: time within two days, date beyond. */
export function formatAxisTime(ts: number, spanMs: number, options: TimeOptions = {}): string {
  if (spanMs <= 2 * 86_400_000) {
    return formatTime(ts, options);
  }
  return formatter(options, { month: "short", day: "numeric" }).format(ts);
}
