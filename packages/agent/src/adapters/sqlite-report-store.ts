import {
  DEFAULT_REPORT_SCHEDULE,
  type Report,
  type ReportSchedule,
  reportScheduleSchema,
  reportSchema,
} from "@mac-agent/shared";
import type { ReportStorePort } from "../ports/index.ts";
import type { SqlDriver } from "./sql/driver.ts";
import { migrateAgentDb } from "./sqlite-run-store.ts";

const SCHEDULE_KEY = "report_schedule";
const NEXT_RUN_KEY = "report_next_run_at";

/** `ReportStorePort` on `agent.db`. A report is stored whole, as it was produced. */
export function createSqliteReportStore(db: SqlDriver): ReportStorePort {
  migrateAgentDb(db);
  const setting = (key: string) =>
    db.prepare("SELECT value FROM settings WHERE key = ?").get(key)?.value;
  const setSetting = (key: string, value: string) =>
    db.prepare("INSERT OR REPLACE INTO settings VALUES (?, ?)").run(key, value);
  const parse = (body: unknown): Report | null => {
    const parsed = reportSchema.safeParse(JSON.parse(String(body)));
    return parsed.success ? parsed.data : null;
  };

  return {
    save(report) {
      db.prepare("INSERT OR REPLACE INTO report VALUES (?, ?, ?)").run(
        report.id,
        report.createdAt,
        JSON.stringify(report),
      );
    },
    list() {
      return db
        .prepare("SELECT body FROM report ORDER BY created_at DESC, id")
        .all()
        .flatMap((row) => {
          const report = parse(row.body);
          if (report === null) {
            return [];
          }
          const { id, title, createdAt, fromMs, toMs, kind } = report;
          return [{ id, title, createdAt, fromMs, toMs, kind }];
        });
    },
    get(id) {
      const row = db.prepare("SELECT body FROM report WHERE id = ?").get(id);
      return row === undefined ? null : parse(row.body);
    },
    delete(id) {
      const exists = db.prepare("SELECT 1 AS x FROM report WHERE id = ?").get(id) !== undefined;
      db.prepare("DELETE FROM report WHERE id = ?").run(id);
      return exists;
    },
    schedule(): ReportSchedule {
      const stored = setting(SCHEDULE_KEY);
      const parsed = reportScheduleSchema.safeParse(
        stored === undefined ? undefined : JSON.parse(String(stored)),
      );
      return parsed.success ? parsed.data : DEFAULT_REPORT_SCHEDULE;
    },
    setSchedule(schedule) {
      setSetting(SCHEDULE_KEY, JSON.stringify(schedule));
    },
    nextRunAt() {
      const stored = setting(NEXT_RUN_KEY);
      return stored === undefined || stored === "" ? null : Number(stored);
    },
    setNextRunAt(at) {
      setSetting(NEXT_RUN_KEY, at === null ? "" : String(at));
    },
  };
}
