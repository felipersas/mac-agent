import { randomUUID } from "node:crypto";
import { type Anomaly, type AnomalyKind, anomalyKindSchema } from "@mac-agent/shared";
import type { AnomalyStorePort } from "../ports/index.ts";
import type { SqlDriver, SqlRow, SqlValue } from "./sql/driver.ts";
import { migrateAgentDb } from "./sqlite-run-store.ts";

/** A condition that comes back within this long continues the same anomaly. */
const REOPEN_WINDOW_MS = 15 * 60_000;
const MUTED_KEY = "muted_anomaly_kinds";

function anomaly(row: SqlRow): Anomaly {
  return {
    id: String(row.id),
    kind: String(row.kind) as AnomalyKind,
    subject: String(row.subject),
    severity: String(row.severity) as Anomaly["severity"],
    summary: String(row.summary),
    detail: JSON.parse(String(row.detail)) as Anomaly["detail"],
    startedAt: Number(row.started_at),
    lastSeenAt: Number(row.last_seen_at),
    endedAt: row.ended_at === null ? null : Number(row.ended_at),
    dismissed: Number(row.dismissed) !== 0,
  };
}

/** `AnomalyStorePort` on `agent.db`. */
export function createSqliteAnomalyStore(db: SqlDriver): AnomalyStorePort {
  migrateAgentDb(db);
  const run = (sql: string, ...params: SqlValue[]) => db.prepare(sql).run(...params);
  const all = (sql: string, ...params: SqlValue[]) =>
    db
      .prepare(sql)
      .all(...params)
      .map(anomaly);

  const store: AnomalyStorePort = {
    reconcile(candidates, now) {
      return db.transaction(() => {
        const opened: Anomaly[] = [];
        const seen = new Set<string>();
        for (const candidate of candidates) {
          // The latest anomaly for this subject, if it is open or ended recently.
          const [current] = all(
            `SELECT * FROM anomaly WHERE kind = ? AND subject = ?
             AND (ended_at IS NULL OR ended_at >= ?) ORDER BY started_at DESC LIMIT 1`,
            candidate.kind,
            candidate.subject,
            now - REOPEN_WINDOW_MS,
          );
          const detail = JSON.stringify(candidate.detail);
          if (current === undefined) {
            const id = `anomaly_${randomUUID()}`;
            run(
              "INSERT INTO anomaly VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, 0)",
              id,
              candidate.kind,
              candidate.subject,
              candidate.severity,
              candidate.summary,
              detail,
              now,
              now,
            );
            seen.add(id);
            const created = store.get(id);
            if (created !== null) {
              opened.push(created);
            }
          } else {
            run(
              `UPDATE anomaly SET last_seen_at = ?, ended_at = NULL, severity = ?, summary = ?,
               detail = ? WHERE id = ?`,
              now,
              candidate.severity,
              candidate.summary,
              detail,
              current.id,
            );
            seen.add(current.id);
          }
        }
        const closed = all("SELECT * FROM anomaly WHERE ended_at IS NULL").filter(
          (open) => !seen.has(open.id),
        );
        for (const gone of closed) {
          // It ended when it was last seen, not when we noticed.
          run("UPDATE anomaly SET ended_at = last_seen_at WHERE id = ?", gone.id);
        }
        return { opened, closed: closed.map((gone) => ({ ...gone, endedAt: gone.lastSeenAt })) };
      });
    },

    list(filter = {}) {
      const where = ["1 = 1"];
      const params: SqlValue[] = [];
      if (filter.open === true) {
        where.push("ended_at IS NULL");
      }
      if (filter.includeDismissed !== true) {
        where.push("dismissed = 0");
      }
      if (filter.since !== undefined) {
        where.push("(ended_at IS NULL OR ended_at >= ?)");
        params.push(filter.since);
      }
      return all(
        `SELECT * FROM anomaly WHERE ${where.join(" AND ")} ORDER BY started_at DESC, id LIMIT 200`,
        ...params,
      );
    },

    get(id) {
      return all("SELECT * FROM anomaly WHERE id = ?", id)[0] ?? null;
    },

    dismiss(id) {
      if (store.get(id) === null) {
        return false;
      }
      run("UPDATE anomaly SET dismissed = 1 WHERE id = ?", id);
      return true;
    },

    mutedKinds() {
      const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(MUTED_KEY);
      const parsed = anomalyKindSchema.array().safeParse(JSON.parse(String(row?.value ?? "[]")));
      return parsed.success ? parsed.data : [];
    },

    setMutedKinds(kinds) {
      run(
        "INSERT OR REPLACE INTO settings VALUES (?, ?)",
        MUTED_KEY,
        JSON.stringify([...new Set(kinds)]),
      );
    },
  };
  return store;
}
