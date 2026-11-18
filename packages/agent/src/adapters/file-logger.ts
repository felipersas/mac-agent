import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname } from "node:path";
import pino from "pino";
import type { LoggerPort } from "../ports/index.ts";

const MAX_BYTES = 5 * 1024 * 1024;
const MASK = "[redacted]";

export interface FileLogger extends LoggerPort {
  /** Registers a value that must never be written, e.g. an API key. */
  addSecret(value: string): void;
  flush(): void;
}

/** Keeps one previous file once the log passes 5 MB. */
function rotate(path: string): void {
  if (existsSync(path) && statSync(path).size > MAX_BYTES) {
    renameSync(path, `${path}.1`);
  }
}

/**
 * Structured JSON log in a local file. Every line is scrubbed of registered
 * secrets before it is written, whatever field they appear in.
 */
export function createFileLogger(path: string): FileLogger {
  mkdirSync(dirname(path), { recursive: true });
  rotate(path);
  const secrets = new Set<string>();
  const destination = pino.destination({ dest: path, sync: true, mkdir: true });
  const logger = pino(
    {
      base: null,
      redact: {
        paths: ["token", "apiKey", "authorization", "*.token", "*.apiKey", "*.authorization"],
        censor: MASK,
      },
      hooks: {
        streamWrite(line) {
          let safe = line;
          for (const secret of secrets) {
            safe = safe.replaceAll(secret, MASK);
          }
          return safe;
        },
      },
    },
    destination,
  );
  return {
    info: (message, fields) => logger.info(fields ?? {}, message),
    warn: (message, fields) => logger.warn(fields ?? {}, message),
    error: (message, fields) => logger.error(fields ?? {}, message),
    addSecret(value) {
      // Short values would mask ordinary text.
      if (value.length >= 8) {
        secrets.add(value);
      }
    },
    flush: () => destination.flushSync(),
  };
}

export const silentLogger: LoggerPort = { info() {}, warn() {}, error() {} };
