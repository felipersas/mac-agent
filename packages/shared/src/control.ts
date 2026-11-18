import { z } from "zod";

/**
 * Control channel between the Rust core (host) and the agent sidecar.
 * One JSON object per line: host -> sidecar on stdin, sidecar -> host on stdout.
 */

export const HEARTBEAT_INTERVAL_MS = 2000;

export const initMessageSchema = z.object({
  type: z.literal("init"),
  token: z.string().min(32),
  allowedOrigins: z.array(z.string()).default([]),
  /** App data directory: holds `metrics.db` (read-only here), `agent.db` and logs. */
  dataDir: z.string().min(1),
});

export const shutdownMessageSchema = z.object({
  type: z.literal("shutdown"),
});

/**
 * API keys from the macOS Keychain, sent after `init` and whenever one changes.
 * The sidecar keeps them in memory only. A provider missing from the map has
 * no key.
 */
export const secretsMessageSchema = z.object({
  type: z.literal("secrets"),
  providers: z.record(z.string(), z.string()),
});

export const hostMessageSchema = z.discriminatedUnion("type", [
  initMessageSchema,
  shutdownMessageSchema,
  secretsMessageSchema,
]);

export const readyMessageSchema = z.object({
  type: z.literal("ready"),
  port: z.number().int().min(1).max(65535),
});

export const heartbeatMessageSchema = z.object({
  type: z.literal("heartbeat"),
});

export const sidecarMessageSchema = z.discriminatedUnion("type", [
  readyMessageSchema,
  heartbeatMessageSchema,
]);

export type InitMessage = z.infer<typeof initMessageSchema>;
export type HostMessage = z.infer<typeof hostMessageSchema>;
export type SidecarMessage = z.infer<typeof sidecarMessageSchema>;

export type ParseResult<T> = { ok: true; data: T } | { ok: false; error: string };

function parseLine<T>(schema: z.ZodType<T>, line: string): ParseResult<T> {
  let json: unknown;
  try {
    json = JSON.parse(line);
  } catch {
    return { ok: false, error: "not valid JSON" };
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    return { ok: false, error: z.prettifyError(result.error) };
  }
  return { ok: true, data: result.data };
}

export function parseHostLine(line: string): ParseResult<HostMessage> {
  return parseLine(hostMessageSchema, line);
}

export function parseSidecarLine(line: string): ParseResult<SidecarMessage> {
  return parseLine(sidecarMessageSchema, line);
}

export function encodeMessage(message: HostMessage | SidecarMessage): string {
  return `${JSON.stringify(message)}\n`;
}
