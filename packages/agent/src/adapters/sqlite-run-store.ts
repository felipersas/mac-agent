import { randomUUID } from "node:crypto";
import {
  type ModelCall,
  type ProviderSettings,
  providerSettingsSchema,
  type RunEvent,
  type RunStatus,
  type RunSummary,
  type RunTotals,
  type Thread,
  type Usage,
  type UsageReport,
} from "@mac-agent/shared";
import type { ClockPort, RunStorePort } from "../ports/index.ts";
import type { SqlDriver, SqlRow, SqlValue } from "./sql/driver.ts";

/** Forward-only migrations of `agent.db`; the index + 1 is the version. */
const MIGRATIONS = [
  `CREATE TABLE thread (
     id TEXT PRIMARY KEY,
     title TEXT NOT NULL,
     created_at INTEGER NOT NULL,
     updated_at INTEGER NOT NULL
   ) STRICT;
   CREATE TABLE run (
     id TEXT PRIMARY KEY,
     thread_id TEXT NOT NULL,
     input TEXT NOT NULL,
     status TEXT NOT NULL CHECK (status IN ('running', 'finished', 'failed', 'cancelled')),
     started_at INTEGER NOT NULL,
     finished_at INTEGER
   ) STRICT;
   CREATE INDEX idx_run_thread ON run (thread_id, started_at);
   CREATE TABLE run_event (
     run_id TEXT NOT NULL,
     seq INTEGER NOT NULL,
     ts INTEGER NOT NULL,
     type TEXT NOT NULL,
     body TEXT NOT NULL,
     PRIMARY KEY (run_id, seq)
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE model_call (
     id TEXT PRIMARY KEY,
     run_id TEXT NOT NULL,
     ts INTEGER NOT NULL,
     provider TEXT NOT NULL,
     model TEXT NOT NULL,
     payload TEXT,
     input_tokens INTEGER,
     output_tokens INTEGER,
     cost_usd REAL
   ) STRICT;
   CREATE INDEX idx_model_call_run ON model_call (run_id, ts);
   CREATE TABLE redaction_map (
     thread_id TEXT NOT NULL,
     placeholder TEXT NOT NULL,
     value TEXT NOT NULL,
     PRIMARY KEY (thread_id, placeholder)
   ) STRICT, WITHOUT ROWID;
   CREATE TABLE settings (
     key TEXT PRIMARY KEY,
     value TEXT NOT NULL
   ) STRICT;`,
  `CREATE TABLE anomaly (
     id TEXT PRIMARY KEY,
     kind TEXT NOT NULL,
     subject TEXT NOT NULL,
     severity TEXT NOT NULL,
     summary TEXT NOT NULL,
     detail TEXT NOT NULL,
     started_at INTEGER NOT NULL,
     last_seen_at INTEGER NOT NULL,
     ended_at INTEGER,
     dismissed INTEGER NOT NULL DEFAULT 0
   ) STRICT;
   CREATE INDEX idx_anomaly_subject ON anomaly (kind, subject, started_at);
   CREATE INDEX idx_anomaly_started ON anomaly (started_at);`,
  `ALTER TABLE run ADD COLUMN mode TEXT NOT NULL DEFAULT 'chat';`,
  `CREATE TABLE report (
     id TEXT PRIMARY KEY,
     created_at INTEGER NOT NULL,
     body TEXT NOT NULL
   ) STRICT;
   CREATE INDEX idx_report_created ON report (created_at);`,
];

/** Events kept forever so that old conversations still show their answers. */
const DURABLE_EVENTS = [
  "run.started",
  "plan.created",
  "investigation.completed",
  "message.completed",
  "run.finished",
  "run.failed",
  "run.cancelled",
];

const PROVIDER_KEY = "provider";

export function migrateAgentDb(db: SqlDriver): void {
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
  const current = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
  MIGRATIONS.slice(current).forEach((sql, offset) => {
    db.transaction(() => {
      db.exec(sql);
      db.exec(`PRAGMA user_version = ${current + offset + 1}`);
    });
  });
}

const TOTALS = `COALESCE(SUM(m.input_tokens), 0) AS input_tokens,
                COALESCE(SUM(m.output_tokens), 0) AS output_tokens,
                SUM(m.cost_usd) AS cost_usd, COUNT(m.id) AS model_calls`;

function totals(row: SqlRow | undefined): RunTotals {
  return {
    inputTokens: Number(row?.input_tokens ?? 0),
    outputTokens: Number(row?.output_tokens ?? 0),
    costUsd: row?.cost_usd === null || row?.cost_usd === undefined ? null : Number(row.cost_usd),
    modelCalls: Number(row?.model_calls ?? 0),
  };
}

function thread(row: SqlRow): Thread {
  return {
    id: String(row.id),
    title: String(row.title),
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

/** `RunStorePort` on `agent.db`. The sidecar is its only reader and writer. */
export function createSqliteRunStore(db: SqlDriver, clock: ClockPort): RunStorePort {
  migrateAgentDb(db);
  const run = (sql: string, ...params: SqlValue[]) => db.prepare(sql).run(...params);
  const get = (sql: string, ...params: SqlValue[]) => db.prepare(sql).get(...params);
  const all = (sql: string, ...params: SqlValue[]) => db.prepare(sql).all(...params);

  const RUN_SELECT = `SELECT r.*, ${TOTALS} FROM run r LEFT JOIN model_call m ON m.run_id = r.id`;
  const summary = (row: SqlRow): RunSummary => ({
    id: String(row.id),
    threadId: String(row.thread_id),
    input: String(row.input),
    mode: String(row.mode) as RunSummary["mode"],
    status: String(row.status) as RunStatus,
    startedAt: Number(row.started_at),
    finishedAt: row.finished_at === null ? null : Number(row.finished_at),
    totals: totals(row),
  });

  const store: RunStorePort = {
    createThread(title) {
      const now = clock.now();
      const id = `thread_${randomUUID()}`;
      run("INSERT INTO thread VALUES (?, ?, ?, ?)", id, title, now, now);
      return { id, title, createdAt: now, updatedAt: now };
    },
    listThreads: () => all("SELECT * FROM thread ORDER BY updated_at DESC, id").map(thread),
    getThread(id) {
      const row = get("SELECT * FROM thread WHERE id = ?", id);
      return row === undefined ? null : thread(row);
    },
    renameThread(id, title) {
      run("UPDATE thread SET title = ? WHERE id = ?", title, id);
      return store.getThread(id);
    },
    deleteThread(id) {
      if (store.getThread(id) === null) {
        return false;
      }
      db.transaction(() => {
        const runs = "SELECT id FROM run WHERE thread_id = ?";
        run(`DELETE FROM run_event WHERE run_id IN (${runs})`, id);
        run(`DELETE FROM model_call WHERE run_id IN (${runs})`, id);
        run("DELETE FROM run WHERE thread_id = ?", id);
        run("DELETE FROM redaction_map WHERE thread_id = ?", id);
        run("DELETE FROM thread WHERE id = ?", id);
      });
      return true;
    },

    createRun(threadId, input, mode = "chat") {
      const now = clock.now();
      const id = `run_${randomUUID()}`;
      db.transaction(() => {
        run(
          "INSERT INTO run (id, thread_id, input, status, started_at, mode) VALUES (?, ?, ?, 'running', ?, ?)",
          id,
          threadId,
          input,
          now,
          mode,
        );
        run("UPDATE thread SET updated_at = ? WHERE id = ?", now, threadId);
      });
      return {
        id,
        threadId,
        input,
        mode,
        status: "running",
        startedAt: now,
        finishedAt: null,
        totals: totals(undefined),
      };
    },
    getRun(id) {
      const row = get(`${RUN_SELECT} WHERE r.id = ? GROUP BY r.id`, id);
      return row === undefined ? null : summary(row);
    },
    listRuns: (threadId) =>
      all(
        `${RUN_SELECT} WHERE r.thread_id = ? GROUP BY r.id ORDER BY r.started_at, r.id`,
        threadId,
      ).map(summary),
    activeRun(threadId) {
      const row = get(
        `${RUN_SELECT} WHERE r.thread_id = ? AND r.status = 'running' GROUP BY r.id LIMIT 1`,
        threadId,
      );
      return row === undefined ? null : summary(row);
    },
    finishRun(id, status) {
      run("UPDATE run SET status = ?, finished_at = ? WHERE id = ?", status, clock.now(), id);
    },
    failInterruptedRuns() {
      const interrupted = all("SELECT id FROM run WHERE status = 'running'");
      for (const row of interrupted) {
        const id = String(row.id);
        store.appendEvent(id, {
          type: "run.failed",
          code: "internal",
          message: "The app was closed while this answer was being written.",
        });
        store.finishRun(id, "failed");
      }
      return interrupted.length;
    },

    appendEvent(runId, body) {
      return db.transaction(() => {
        const last = get("SELECT MAX(seq) AS seq FROM run_event WHERE run_id = ?", runId);
        const event = { ...body, runId, seq: Number(last?.seq ?? 0) + 1, ts: clock.now() };
        run(
          "INSERT INTO run_event VALUES (?, ?, ?, ?, ?)",
          runId,
          event.seq,
          event.ts,
          body.type,
          JSON.stringify(body),
        );
        return event as RunEvent;
      });
    },
    eventsAfter: (runId, seq) =>
      all(
        "SELECT seq, ts, body FROM run_event WHERE run_id = ? AND seq > ? ORDER BY seq",
        runId,
        seq,
      ).map(
        (row) =>
          ({
            ...JSON.parse(String(row.body)),
            runId,
            seq: Number(row.seq),
            ts: Number(row.ts),
          }) as RunEvent,
      ),

    recordModelCall(call) {
      const id = `call_${randomUUID()}`;
      run(
        "INSERT INTO model_call (id, run_id, ts, provider, model, payload) VALUES (?, ?, ?, ?, ?, ?)",
        id,
        call.runId,
        clock.now(),
        call.provider,
        call.model,
        JSON.stringify(call.payload),
      );
      return id;
    },
    recordUsage(modelCallId, usage: Usage) {
      run(
        "UPDATE model_call SET input_tokens = ?, output_tokens = ?, cost_usd = ? WHERE id = ?",
        usage.inputTokens,
        usage.outputTokens,
        usage.costUsd,
        modelCallId,
      );
    },
    modelCalls: (runId) =>
      all("SELECT * FROM model_call WHERE run_id = ? ORDER BY ts, rowid", runId).map(
        (row): ModelCall => ({
          id: String(row.id),
          ts: Number(row.ts),
          provider: String(row.provider),
          model: String(row.model),
          payload: row.payload === null ? null : JSON.parse(String(row.payload)),
          usage:
            row.input_tokens === null
              ? null
              : {
                  provider: String(row.provider),
                  model: String(row.model),
                  inputTokens: Number(row.input_tokens),
                  outputTokens: Number(row.output_tokens),
                  costUsd: row.cost_usd === null ? null : Number(row.cost_usd),
                },
        }),
      ),
    usageReport(range): UsageReport {
      const where = "FROM model_call m WHERE m.ts >= ? AND m.ts < ?";
      const window = [range.fromMs, range.toMs];
      return {
        total: totals(get(`SELECT ${TOTALS} ${where}`, ...window)),
        byDay: all(
          `SELECT date(m.ts / 1000, 'unixepoch', 'localtime') AS day, ${TOTALS} ${where}
           GROUP BY day ORDER BY day`,
          ...window,
        ).map((row) => ({ day: String(row.day), ...totals(row) })),
        byThread: all(
          `SELECT r.thread_id AS thread_id, ${TOTALS} FROM model_call m
           JOIN run r ON r.id = m.run_id WHERE m.ts >= ? AND m.ts < ?
           GROUP BY r.thread_id ORDER BY r.thread_id`,
          ...window,
        ).map((row) => ({ threadId: String(row.thread_id), ...totals(row) })),
      };
    },

    redactionEntries: (threadId) =>
      all("SELECT placeholder, value FROM redaction_map WHERE thread_id = ?", threadId).map(
        (row) => ({
          placeholder: String(row.placeholder),
          value: String(row.value),
        }),
      ),
    addRedactionEntries(threadId, entries) {
      db.transaction(() => {
        for (const entry of entries) {
          run(
            "INSERT OR IGNORE INTO redaction_map VALUES (?, ?, ?)",
            threadId,
            entry.placeholder,
            entry.value,
          );
        }
      });
    },

    getProviderSettings(): ProviderSettings | null {
      const row = get("SELECT value FROM settings WHERE key = ?", PROVIDER_KEY);
      if (row === undefined) {
        return null;
      }
      const parsed = providerSettingsSchema.safeParse(JSON.parse(String(row.value)));
      return parsed.success ? parsed.data : null;
    },
    setProviderSettings(settings) {
      run("INSERT OR REPLACE INTO settings VALUES (?, ?)", PROVIDER_KEY, JSON.stringify(settings));
    },

    expire(beforeMs) {
      const keep = DURABLE_EVENTS.map((type) => `'${type}'`).join(", ");
      db.transaction(() => {
        run(`DELETE FROM run_event WHERE ts < ? AND type NOT IN (${keep})`, beforeMs);
        run("UPDATE model_call SET payload = NULL WHERE ts < ?", beforeMs);
      });
    },
  };
  return store;
}
