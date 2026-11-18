import type { HealthResponse } from "@mac-agent/shared";
import { Hono } from "hono";
import { bearerAuth, originGuard } from "./auth.ts";

export interface AppDeps {
  readonly token: string;
  readonly allowedOrigins: readonly string[];
  readonly version: string;
  readonly now: () => number;
  readonly startedAt: number;
}

export function createApp(deps: AppDeps): Hono {
  const app = new Hono();

  // Order matters: origin is checked (and preflight answered) before the token.
  app.use("*", originGuard(deps.allowedOrigins));
  app.use("*", bearerAuth(deps.token));

  app.get("/health", (c) => {
    const body: HealthResponse = {
      status: "ok",
      version: deps.version,
      uptimeMs: deps.now() - deps.startedAt,
    };
    return c.json(body);
  });

  return app;
}
