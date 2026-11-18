import { beforeEach, describe, expect, it } from "vitest";
import type { Candidate } from "../domain/anomalies/detectors.ts";
import type { AnomalyStorePort } from "../ports/index.ts";
import { openNodeDatabase } from "./sql/node-driver.ts";
import { createSqliteAnomalyStore } from "./sqlite-anomaly-store.ts";

const MINUTE = 60_000;
const T0 = 1_800_000_000_000;
let store: AnomalyStorePort;

beforeEach(() => {
  store = createSqliteAnomalyStore(openNodeDatabase(":memory:"));
});

const cpu = (subject: string, averagePct = 250): Candidate => ({
  kind: "sustainedCpu",
  subject,
  severity: "warning",
  summary: `${subject} is busy`,
  detail: { averagePct },
});

describe("anomaly lifecycle", () => {
  it("keeps one anomaly for a condition that lasts two hours", () => {
    for (let minute = 0; minute <= 120; minute += 1) {
      const result = store.reconcile([cpu("rustc", 200 + minute)], T0 + minute * MINUTE);
      expect(result.opened).toHaveLength(minute === 0 ? 1 : 0);
    }
    const [only, ...rest] = store.list();
    expect(rest).toEqual([]);
    expect(only).toMatchObject({
      subject: "rustc",
      startedAt: T0,
      lastSeenAt: T0 + 120 * MINUTE,
      endedAt: null,
      detail: { averagePct: 320 },
    });
  });

  it("closes an anomaly at the time it was last seen", () => {
    store.reconcile([cpu("rustc")], T0);
    store.reconcile([cpu("rustc")], T0 + 5 * MINUTE);
    const { closed } = store.reconcile([], T0 + 6 * MINUTE);
    expect(closed).toHaveLength(1);
    expect(store.list()[0]).toMatchObject({ endedAt: T0 + 5 * MINUTE });
    expect(store.list({ open: true })).toEqual([]);
  });

  it("reopens the same anomaly when the condition returns within 15 minutes", () => {
    store.reconcile([cpu("rustc")], T0);
    store.reconcile([], T0 + MINUTE);
    const again = store.reconcile([cpu("rustc")], T0 + 10 * MINUTE);
    expect(again.opened).toEqual([]);
    expect(store.list()).toHaveLength(1);
    expect(store.list()[0]).toMatchObject({ startedAt: T0, endedAt: null });
  });

  it("opens a new anomaly when it returns later, and keeps subjects apart", () => {
    store.reconcile([cpu("rustc")], T0);
    store.reconcile([], T0 + MINUTE);
    const later = store.reconcile([cpu("rustc"), cpu("node")], T0 + 60 * MINUTE);
    expect(later.opened.map((item) => item.subject).sort()).toEqual(["node", "rustc"]);
    expect(store.list()).toHaveLength(3);
    expect(store.list({ since: T0 + 30 * MINUTE })).toHaveLength(2);
  });
});

describe("dismissal and muting", () => {
  it("hides dismissed anomalies by default and keeps them under a filter", () => {
    const { opened } = store.reconcile([cpu("rustc"), cpu("node")], T0);
    const id = opened[0]?.id ?? "";
    expect(store.dismiss(id)).toBe(true);
    expect(store.dismiss("nope")).toBe(false);
    expect(store.list().map((item) => item.id)).not.toContain(id);
    expect(store.list({ includeDismissed: true })).toHaveLength(2);
    expect(store.get(id)?.dismissed).toBe(true);
  });

  it("remembers muted kinds", () => {
    expect(store.mutedKinds()).toEqual([]);
    store.setMutedKinds(["newLoginItem", "newLoginItem", "diskDrop"]);
    expect(store.mutedKinds()).toEqual(["newLoginItem", "diskDrop"]);
  });
});
