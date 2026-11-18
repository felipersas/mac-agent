import { healthResponseSchema } from "@mac-agent/shared";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/index.ts";

const TOKEN = "t".repeat(64);
const ORIGIN = "tauri://localhost";

function makeApp() {
  return createApp({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: "1.2.3",
    now: () => 1500,
    startedAt: 1000,
  });
}

function auth(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` };
}

describe("sidecar http app", () => {
  it("serves health with a valid token", async () => {
    const res = await makeApp().request("/health", { headers: auth(TOKEN) });
    expect(res.status).toBe(200);
    expect(healthResponseSchema.parse(await res.json())).toEqual({
      status: "ok",
      version: "1.2.3",
      uptimeMs: 500,
    });
  });

  it("rejects a request without a token", async () => {
    const res = await makeApp().request("/health");
    expect(res.status).toBe(401);
  });

  it("rejects a wrong token, including one from a previous launch", async () => {
    const res = await makeApp().request("/health", { headers: auth("x".repeat(64)) });
    expect(res.status).toBe(401);
  });

  it("rejects a token of a different length", async () => {
    const res = await makeApp().request("/health", { headers: auth("short") });
    expect(res.status).toBe(401);
  });

  it("rejects a foreign browser origin even with a valid token", async () => {
    const res = await makeApp().request("/health", {
      headers: { ...auth(TOKEN), Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBeNull();
  });

  it("allows the webview origin and echoes it for CORS", async () => {
    const res = await makeApp().request("/health", {
      headers: { ...auth(TOKEN), Origin: ORIGIN },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
  });

  it("answers preflight for the webview origin without a token", async () => {
    const res = await makeApp().request("/health", {
      method: "OPTIONS",
      headers: { Origin: ORIGIN, "Access-Control-Request-Headers": "authorization" },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Headers")).toContain("Authorization");
  });

  it("rejects preflight from a foreign origin", async () => {
    const res = await makeApp().request("/health", {
      method: "OPTIONS",
      headers: { Origin: "https://evil.example" },
    });
    expect(res.status).toBe(403);
  });
});
