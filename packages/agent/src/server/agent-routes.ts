import {
  createThreadRequestSchema,
  generateReportRequestSchema,
  isTerminalEvent,
  mutedKindsSchema,
  type ProviderSettings,
  type ProviderStatus,
  type ProviderTestResult,
  providerSettingsSchema,
  type Report,
  type RunDetail,
  reportScheduleSchema,
  startRunRequestSchema,
  updateThreadRequestSchema,
} from "@mac-agent/shared";
import type { Context } from "hono";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import type { z } from "zod";
import { toAgentError } from "../domain/errors.ts";
import type { TimeRange } from "../domain/metrics.ts";
import type { AnomalyStorePort, ClockPort, ReportStorePort, RunStorePort } from "../ports/index.ts";
import {
  DEFAULT_THREAD_TITLE,
  RunConflictError,
  type RunManager,
  threadHistory,
} from "./run-manager.ts";

export interface AgentServices {
  readonly store: RunStorePort;
  readonly runs: RunManager;
  readonly anomalies: AnomalyStorePort;
  readonly reports: ReportStorePort;
  /** Builds and saves a report for a range. */
  readonly generateReport: (range: TimeRange) => Promise<Report>;
  /** Background work due about once a minute (anomaly detection, schedules). */
  readonly tick: () => void;
  readonly clock: ClockPort;
  readonly providerStatus: () => ProviderStatus;
  readonly testProvider: (settings: ProviderSettings) => Promise<ProviderTestResult>;
  /** Removes a thread's graph checkpoints. */
  readonly forgetThread: (threadId: string) => Promise<void>;
}

const DAY_MS = 86_400_000;

async function body<T>(c: Context, schema: z.ZodType<T>): Promise<T | Response> {
  const parsed = schema.safeParse(await c.req.json().catch(() => null));
  return parsed.success ? parsed.data : c.json({ error: "invalid_request" }, 400);
}

const notFound = (c: Context) => c.json({ error: "not_found" }, 404);

/** The run API: threads, runs, the event stream, usage and provider settings. */
export function agentRoutes(services: AgentServices): Hono {
  const { store, runs } = services;
  const app = new Hono();

  app.get("/threads", (c) => c.json(store.listThreads()));

  app.post("/threads", async (c) => {
    const request = await body(c, createThreadRequestSchema);
    if (request instanceof Response) {
      return request;
    }
    return c.json(store.createThread(request.title ?? DEFAULT_THREAD_TITLE), 201);
  });

  app.patch("/threads/:id", async (c) => {
    const request = await body(c, updateThreadRequestSchema);
    if (request instanceof Response) {
      return request;
    }
    const thread = store.renameThread(c.req.param("id"), request.title);
    return thread === null ? notFound(c) : c.json(thread);
  });

  app.delete("/threads/:id", async (c) => {
    const id = c.req.param("id");
    const running = store.activeRun(id);
    if (running !== null) {
      runs.cancel(running.id);
      await runs.settled(running.id);
    }
    if (!store.deleteThread(id)) {
      return notFound(c);
    }
    await services.forgetThread(id);
    return c.body(null, 204);
  });

  app.get("/threads/:id/exchanges", (c) => {
    const id = c.req.param("id");
    return store.getThread(id) === null ? notFound(c) : c.json(threadHistory(store, id));
  });

  app.post("/threads/:id/runs", async (c) => {
    const id = c.req.param("id");
    if (store.getThread(id) === null) {
      return notFound(c);
    }
    const request = await body(c, startRunRequestSchema);
    if (request instanceof Response) {
      return request;
    }
    try {
      return c.json({ runId: runs.start(id, request.input, request.mode).id }, 201);
    } catch (error) {
      if (error instanceof RunConflictError) {
        return c.json({ error: "run_active", message: error.message }, 409);
      }
      throw error;
    }
  });

  app.get("/runs/:id", (c) => {
    const run = store.getRun(c.req.param("id"));
    if (run === null) {
      return notFound(c);
    }
    const detail: RunDetail = { ...run, modelCalls: store.modelCalls(run.id) };
    return c.json(detail);
  });

  app.post("/runs/:id/cancel", (c) => {
    const id = c.req.param("id");
    if (store.getRun(id) === null) {
      return notFound(c);
    }
    return c.json({ cancelled: runs.cancel(id) });
  });

  app.get("/runs/:id/events", (c) => {
    const id = c.req.param("id");
    if (store.getRun(id) === null) {
      return notFound(c);
    }
    // A reconnecting client says which event it saw last and gets the rest.
    const after = Number(c.req.header("Last-Event-ID") ?? c.req.query("after") ?? 0);
    return streamSSE(c, async (stream) => {
      const queue: Parameters<Parameters<RunManager["subscribe"]>[2]>[0][] = [];
      let wake = () => {};
      let closed = false;
      const unsubscribe = runs.subscribe(id, Number.isFinite(after) ? after : 0, (event) => {
        queue.push(event);
        wake();
      });
      stream.onAbort(() => {
        closed = true;
        wake();
      });
      try {
        while (!closed) {
          const event = queue.shift();
          if (event === undefined) {
            // Nothing left and the run is over: this subscriber joined after the end.
            if (store.getRun(id)?.status !== "running") {
              break;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
              setTimeout(resolve, 1000);
            });
            continue;
          }
          await stream.writeSSE({
            id: String(event.seq),
            event: event.type,
            data: JSON.stringify(event),
          });
          if (isTerminalEvent(event)) {
            break;
          }
        }
      } finally {
        unsubscribe();
      }
    });
  });

  app.get("/anomalies", (c) => {
    const since = Number(c.req.query("since"));
    return c.json(
      services.anomalies.list({
        open: c.req.query("open") === "1",
        includeDismissed: c.req.query("dismissed") === "1",
        ...(Number.isFinite(since) && since > 0 ? { since } : {}),
      }),
    );
  });

  app.get("/anomalies/muted", (c) => c.json({ kinds: services.anomalies.mutedKinds() }));

  app.put("/anomalies/muted", async (c) => {
    const request = await body(c, mutedKindsSchema);
    if (request instanceof Response) {
      return request;
    }
    services.anomalies.setMutedKinds(request.kinds);
    return c.json({ kinds: services.anomalies.mutedKinds() });
  });

  app.get("/anomalies/:id", (c) => {
    const anomaly = services.anomalies.get(c.req.param("id"));
    return anomaly === null ? notFound(c) : c.json(anomaly);
  });

  app.post("/anomalies/:id/dismiss", (c) =>
    services.anomalies.dismiss(c.req.param("id")) ? c.body(null, 204) : notFound(c),
  );

  app.get("/reports", (c) => c.json(services.reports.list()));

  app.get("/reports/schedule", (c) => c.json(services.reports.schedule()));

  app.put("/reports/schedule", async (c) => {
    const request = await body(c, reportScheduleSchema);
    if (request instanceof Response) {
      return request;
    }
    services.reports.setSchedule(request);
    // The due time is recomputed from the new schedule on the next tick.
    services.reports.setNextRunAt(null);
    return c.json(services.reports.schedule());
  });

  app.post("/reports", async (c) => {
    const request = await body(c, generateReportRequestSchema);
    if (request instanceof Response) {
      return request;
    }
    if (request.toMs <= request.fromMs) {
      return c.json({ error: "invalid_request" }, 400);
    }
    try {
      return c.json(await services.generateReport(request), 201);
    } catch (error) {
      const failure = toAgentError(error);
      return c.json({ error: failure.code, message: failure.message }, 502);
    }
  });

  app.get("/reports/:id", (c) => {
    const report = services.reports.get(c.req.param("id"));
    return report === null ? notFound(c) : c.json(report);
  });

  app.delete("/reports/:id", (c) =>
    services.reports.delete(c.req.param("id")) ? c.body(null, 204) : notFound(c),
  );

  app.get("/usage", (c) => {
    const now = services.clock.now();
    const from = Number(c.req.query("from") ?? now - 30 * DAY_MS);
    const to = Number(c.req.query("to") ?? now + 1);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) {
      return c.json({ error: "invalid_request" }, 400);
    }
    return c.json(store.usageReport({ fromMs: from, toMs: to }));
  });

  app.get("/provider", (c) => c.json(services.providerStatus()));

  app.put("/provider", async (c) => {
    const request = await body(c, providerSettingsSchema);
    if (request instanceof Response) {
      return request;
    }
    store.setProviderSettings(request);
    return c.json(services.providerStatus());
  });

  app.post("/providers/test", async (c) => {
    const request = await body(c, providerSettingsSchema);
    if (request instanceof Response) {
      return request;
    }
    return c.json(await services.testProvider(request));
  });

  return app;
}
