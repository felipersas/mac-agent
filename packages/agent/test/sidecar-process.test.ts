import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { encodeMessage, parseSidecarLine, type SidecarMessage } from "@mac-agent/shared";
import { afterEach, describe, expect, it } from "vitest";

const PACKAGE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const TOKEN = "s".repeat(64);
const DATA_DIR = mkdtempSync(join(tmpdir(), "sidecar-"));

let child: ChildProcessWithoutNullStreams | undefined;

function startSidecar(): ChildProcessWithoutNullStreams {
  child = spawn(process.execPath, ["src/main.ts"], { cwd: PACKAGE_ROOT });
  return child;
}

function nextMessage(
  proc: ChildProcessWithoutNullStreams,
  type: SidecarMessage["type"],
): Promise<SidecarMessage> {
  return new Promise((resolve, reject) => {
    const lines = createInterface({ input: proc.stdout });
    const timer = setTimeout(() => reject(new Error(`no ${type} message`)), 8000);
    lines.on("line", (line) => {
      const parsed = parseSidecarLine(line);
      if (!parsed.ok) {
        reject(new Error(`stdout must carry protocol lines only, got: ${line}`));
        return;
      }
      if (parsed.data.type === type) {
        clearTimeout(timer);
        resolve(parsed.data);
      }
    });
  });
}

function exited(proc: ChildProcessWithoutNullStreams, withinMs: number): Promise<number | null> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("sidecar did not exit")), withinMs);
    proc.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code);
    });
  });
}

afterEach(() => {
  child?.kill("SIGKILL");
  child = undefined;
});

describe("sidecar process", () => {
  it("binds a loopback port after init and serves authenticated health", async () => {
    const proc = startSidecar();
    const ready = nextMessage(proc, "ready");
    proc.stdin.write(
      encodeMessage({ type: "init", token: TOKEN, allowedOrigins: [], dataDir: DATA_DIR }),
    );
    const message = await ready;
    if (message.type !== "ready") {
      throw new Error("expected ready");
    }
    const base = `http://127.0.0.1:${message.port}`;

    const ok = await fetch(`${base}/health`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    expect(ok.status).toBe(200);

    const denied = await fetch(`${base}/health`);
    expect(denied.status).toBe(401);
  });

  it("does not accept connections on non-loopback interfaces", async () => {
    const proc = startSidecar();
    const ready = nextMessage(proc, "ready");
    proc.stdin.write(
      encodeMessage({ type: "init", token: TOKEN, allowedOrigins: [], dataDir: DATA_DIR }),
    );
    const message = await ready;
    if (message.type !== "ready") {
      throw new Error("expected ready");
    }
    const { networkInterfaces } = await import("node:os");
    const external = Object.values(networkInterfaces())
      .flat()
      .find((iface) => iface !== undefined && iface.family === "IPv4" && !iface.internal);
    if (external === undefined) {
      return; // no external interface on this machine; nothing to probe
    }
    await expect(
      fetch(`http://${external.address}:${message.port}/health`, {
        signal: AbortSignal.timeout(2000),
      }),
    ).rejects.toThrow();
  });

  it("emits heartbeats after ready", async () => {
    const proc = startSidecar();
    const heartbeat = nextMessage(proc, "heartbeat");
    proc.stdin.write(
      encodeMessage({ type: "init", token: TOKEN, allowedOrigins: [], dataDir: DATA_DIR }),
    );
    expect((await heartbeat).type).toBe("heartbeat");
  });

  it("exits when stdin closes", async () => {
    const proc = startSidecar();
    const ready = nextMessage(proc, "ready");
    proc.stdin.write(
      encodeMessage({ type: "init", token: TOKEN, allowedOrigins: [], dataDir: DATA_DIR }),
    );
    await ready;
    const exit = exited(proc, 5000);
    proc.stdin.end();
    expect(await exit).toBe(0);
  });

  it("exits on a shutdown message", async () => {
    const proc = startSidecar();
    const ready = nextMessage(proc, "ready");
    proc.stdin.write(
      encodeMessage({ type: "init", token: TOKEN, allowedOrigins: [], dataDir: DATA_DIR }),
    );
    await ready;
    const exit = exited(proc, 5000);
    proc.stdin.write(encodeMessage({ type: "shutdown" }));
    expect(await exit).toBe(0);
  });
});
