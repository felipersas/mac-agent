import { describe, expect, it } from "vitest";
import {
  formatAxisTime,
  formatBytes,
  formatBytesDelta,
  formatDate,
  formatDateTime,
  formatDuration,
  formatPercent,
  formatScore,
  formatTime,
} from "./format.ts";

const UTC = { timeZone: "UTC" };
const TS = Date.UTC(2026, 10, 18, 14, 5, 30);

describe("formatBytes", () => {
  it("uses binary units with one decimal below 100", () => {
    expect(formatBytes(1_610_612_736)).toBe("1.5 GB");
    expect(formatBytes(0)).toBe("0 B");
    expect(formatBytes(1023)).toBe("1023 B");
    expect(formatBytes(1024)).toBe("1.0 KB");
    expect(formatBytes(150 * 1024 * 1024)).toBe("150 MB");
    expect(formatBytes(12.34 * 1024 ** 3)).toBe("12.3 GB");
  });

  it("moves to the next unit instead of printing 1024", () => {
    expect(formatBytes(1024 ** 3 - 1)).toBe("1.0 GB");
  });

  it("shows a dash for missing values", () => {
    expect(formatBytes(null)).toBe("–");
    expect(formatBytes(Number.NaN)).toBe("–");
  });

  it("signs deltas", () => {
    expect(formatBytesDelta(1.2 * 1024 ** 3)).toBe("+1.2 GB");
    expect(formatBytesDelta(-300 * 1024 ** 2)).toBe("−300 MB");
    expect(formatBytesDelta(0)).toBe("0 B");
  });
});

describe("formatPercent", () => {
  it("keeps one decimal only for small values", () => {
    expect(formatPercent(4.26)).toBe("4.3%");
    expect(formatPercent(42.6)).toBe("43%");
    expect(formatPercent(9.96)).toBe("10%");
    expect(formatPercent(312.4)).toBe("312%");
    expect(formatPercent(undefined)).toBe("–");
  });
});

describe("formatDuration", () => {
  it("shows the two largest units", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(200_000)).toBe("3m 20s");
    expect(formatDuration(7_500_000)).toBe("2h 5m");
    expect(formatDuration(3 * 86_400_000 + 4 * 3_600_000)).toBe("3d 4h");
    expect(formatDuration(3_600_000)).toBe("1h");
    expect(formatDuration(-5)).toBe("0s");
  });
});

describe("time", () => {
  it("formats in the requested zone with a 24-hour clock", () => {
    expect(formatTime(TS, UTC)).toBe("14:05");
    expect(formatTime(TS, { timeZone: "America/Sao_Paulo" })).toBe("11:05");
    expect(formatDateTime(TS, UTC)).toBe("Nov 18, 14:05");
    expect(formatDate(TS, UTC)).toBe("Nov 18, 2026");
  });

  it("picks axis labels by span", () => {
    expect(formatAxisTime(TS, 3_600_000, UTC)).toBe("14:05");
    expect(formatAxisTime(TS, 7 * 86_400_000, UTC)).toBe("Nov 18");
  });
});

describe("formatScore", () => {
  it("uses one decimal below 10 and a dash for missing values", () => {
    expect(formatScore(3.14)).toBe("3.1");
    expect(formatScore(42.4)).toBe("42");
    expect(formatScore(null)).toBe("–");
  });
});
