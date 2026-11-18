import { join } from "node:path";
import { serve } from "@hono/node-server";
import { encodeMessage, HEARTBEAT_INTERVAL_MS, type InitMessage } from "@mac-agent/shared";
import { createFileLogger } from "./adapters/file-logger.ts";
import { createLangchainModels } from "./adapters/langchain-model.ts";
import { createLazyMetrics } from "./adapters/lazy-metrics.ts";
import { createMacosSystem } from "./adapters/macos-system.ts";
import { loadDatabaseOpener } from "./adapters/sql/open.ts";
import { createSqliteMetrics } from "./adapters/sqlite-metrics.ts";
import { systemClock } from "./adapters/system-clock.ts";
import { createAgent } from "./agent.ts";
import { startControlChannel } from "./control/stdin-channel.ts";
import { createApp } from "./server/app.ts";
import { AGENT_VERSION } from "./version.ts";

/**
 * Composition root of the agent sidecar.
 *
 * Protocol: the host writes an `init` line on stdin, we bind a free loopback
 * port and answer `ready` on stdout. stdout carries protocol lines only; all
 * diagnostics go to stderr and the log file. When stdin closes the host is
 * gone and we exit. API keys arrive in `secrets` messages and live in memory.
 */

const INIT_TIMEOUT_MS = 10_000;
const TICK_INTERVAL_MS = 60_000;

/** Provider API keys, by provider id. Never written anywhere. */
const secrets = new Map<string, string>();
let onSecret: (value: string) => void = () => {};

function log(message: string): void {
  process.stderr.write(`[sidecar] ${message}\n`);
}

function send(message: Parameters<typeof encodeMessage>[0]): void {
  process.stdout.write(encodeMessage(message));
}

async function start(init: InitMessage): Promise<void> {
  const startedAt = Date.now();
  const logger = createFileLogger(join(init.dataDir, "logs", "agent.log"));
  onSecret = logger.addSecret;
  for (const value of secrets.values()) {
    logger.addSecret(value);
  }
  logger.addSecret(init.token);

  const clock = systemClock;
  const metricsPath = join(init.dataDir, "metrics.db");
  const open = await loadDatabaseOpener();
  const agent = createAgent({
    db: open(join(init.dataDir, "agent.db")),
    metrics: createLazyMetrics(() =>
      createSqliteMetrics(open(metricsPath, { readOnly: true }), clock),
    ),
    clock,
    identity: createMacosSystem().identity(),
    logger,
    models: (store) =>
      createLangchainModels({
        settings: () => store.getProviderSettings(),
        secret: (provider) => secrets.get(provider),
      }),
    secret: (provider) => secrets.get(provider),
  });

  const app = createApp({
    token: init.token,
    allowedOrigins: init.allowedOrigins,
    version: AGENT_VERSION,
    now: Date.now,
    startedAt,
    agent,
  });
  serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, (info) => {
    send({ type: "ready", port: info.port });
    setInterval(() => send({ type: "heartbeat" }), HEARTBEAT_INTERVAL_MS).unref();
    log(`listening on 127.0.0.1:${info.port}`);
    logger.info("sidecar ready", { port: info.port, version: AGENT_VERSION });
    // Detection starts once the collector has had time to record something.
    setTimeout(agent.tick, 15_000).unref();
    setInterval(agent.tick, TICK_INTERVAL_MS).unref();
  });
}

function main(): void {
  let initialized = false;
  const initTimer = setTimeout(() => {
    log("no init message received, exiting");
    process.exit(1);
  }, INIT_TIMEOUT_MS);

  startControlChannel(process.stdin, {
    onMessage: (message) => {
      if (message.type === "shutdown") {
        process.exit(0);
      }
      if (message.type === "secrets") {
        secrets.clear();
        for (const [provider, key] of Object.entries(message.providers)) {
          secrets.set(provider, key);
          onSecret(key);
        }
        return;
      }
      if (initialized) {
        log("ignoring repeated init message");
        return;
      }
      initialized = true;
      clearTimeout(initTimer);
      start(message).catch((error) => {
        log(`failed to start: ${error instanceof Error ? error.message : String(error)}`);
        process.exit(1);
      });
    },
    onInvalid: (reason) => log(`ignoring invalid control message: ${reason}`),
    onClose: () => process.exit(0),
  });
}

main();
