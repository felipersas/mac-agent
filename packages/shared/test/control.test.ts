import { describe, expect, it } from "vitest";
import { encodeMessage, parseHostLine, parseSidecarLine } from "../src/index.ts";

const TOKEN = "a".repeat(64);

describe("control channel messages", () => {
  it("parses a valid init message and defaults allowedOrigins", () => {
    const result = parseHostLine(
      JSON.stringify({ type: "init", token: TOKEN, dataDir: "/tmp/data" }),
    );
    expect(result).toEqual({
      ok: true,
      data: { type: "init", token: TOKEN, allowedOrigins: [], dataDir: "/tmp/data" },
    });
  });

  it("rejects an init message without a data directory", () => {
    expect(parseHostLine(JSON.stringify({ type: "init", token: TOKEN })).ok).toBe(false);
  });

  it("rejects an init message with a short token", () => {
    const result = parseHostLine(JSON.stringify({ type: "init", token: "short" }));
    expect(result.ok).toBe(false);
  });

  it("rejects malformed JSON", () => {
    expect(parseHostLine("{not json")).toEqual({ ok: false, error: "not valid JSON" });
  });

  it("rejects unknown message types", () => {
    expect(parseHostLine(JSON.stringify({ type: "exec", cmd: "rm" })).ok).toBe(false);
    expect(parseSidecarLine(JSON.stringify({ type: "init", token: TOKEN })).ok).toBe(false);
  });

  it("rejects a ready message with an invalid port", () => {
    expect(parseSidecarLine(JSON.stringify({ type: "ready", port: 0 })).ok).toBe(false);
    expect(parseSidecarLine(JSON.stringify({ type: "ready", port: 70000 })).ok).toBe(false);
  });

  it("round-trips encoded messages as single lines", () => {
    const line = encodeMessage({ type: "ready", port: 4242 });
    expect(line.endsWith("\n")).toBe(true);
    expect(line.trimEnd().includes("\n")).toBe(false);
    expect(parseSidecarLine(line.trimEnd())).toEqual({
      ok: true,
      data: { type: "ready", port: 4242 },
    });
  });
});
