import { serve } from "@hono/node-server";
import { encodeMessage, HEARTBEAT_INTERVAL_MS, type InitMessage } from "@mac-agent/shared";
import { startControlChannel } from "./control/stdin-channel.ts";
import { createApp } from "./server/app.ts";
import { AGENT_VERSION } from "./version.ts";

/**
 * Composition root of the agent sidecar.
 *
 * Protocol: the host writes an `init` line on stdin, we bind a free loopback
 * port and answer `ready` on stdout. stdout carries protocol lines only; all
 * diagnostics go to stderr. When stdin closes the host is gone and we exit.
 */

const INIT_TIMEOUT_MS = 10_000;

function log(message: string): void {
  process.stderr.write(`[sidecar] ${message}\n`);
}

function send(message: Parameters<typeof encodeMessage>[0]): void {
  process.stdout.write(encodeMessage(message));
}

function start(init: InitMessage): void {
  const startedAt = Date.now();
  const app = createApp({
    token: init.token,
    allowedOrigins: init.allowedOrigins,
    version: AGENT_VERSION,
    now: Date.now,
    startedAt,
  });
  serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 }, (info) => {
    send({ type: "ready", port: info.port });
    setInterval(() => send({ type: "heartbeat" }), HEARTBEAT_INTERVAL_MS).unref();
    log(`listening on 127.0.0.1:${info.port}`);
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
        return;
      }
      if (initialized) {
        log("ignoring repeated init message");
        return;
      }
      initialized = true;
      clearTimeout(initTimer);
      start(message);
    },
    onInvalid: (reason) => log(`ignoring invalid control message: ${reason}`),
    onClose: () => process.exit(0),
  });
}

main();
