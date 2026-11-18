import { healthResponseSchema } from "@mac-agent/shared";
import { useCallback, useEffect, useState } from "react";
import { commands, events, type SidecarState } from "../../lib/ipc.ts";

const HEALTH_POLL_MS = 5000;

export type Health =
  | { status: "unknown" }
  | { status: "ok"; version: string }
  | { status: "failed"; reason: string };

export interface AgentStatus {
  readonly state: SidecarState;
  readonly health: Health;
  readonly retry: () => void;
}

async function checkHealth(signal: AbortSignal): Promise<Health> {
  try {
    const endpoint = await commands.getSidecarEndpoint();
    const response = await fetch(`${endpoint.baseUrl}/health`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
      signal,
    });
    if (!response.ok) {
      return { status: "failed", reason: `HTTP ${response.status}` };
    }
    const body = healthResponseSchema.safeParse(await response.json());
    return body.success
      ? { status: "ok", version: body.data.version }
      : { status: "failed", reason: "unexpected health response" };
  } catch (error) {
    return { status: "failed", reason: error instanceof Error ? error.message : "unreachable" };
  }
}

export function useAgentStatus(): AgentStatus {
  const [state, setState] = useState<SidecarState>("starting");
  const [health, setHealth] = useState<Health>({ status: "unknown" });

  useEffect(() => {
    let active = true;
    void commands.getSidecarState().then((current) => {
      if (active) {
        setState(current);
      }
    });
    const unlisten = events.sidecarStateChanged.listen((event) => setState(event.payload.state));
    return () => {
      active = false;
      void unlisten.then((stop) => stop());
    };
  }, []);

  useEffect(() => {
    if (state !== "ready") {
      setHealth({ status: "unknown" });
      return;
    }
    const controller = new AbortController();
    const poll = () => {
      void checkHealth(controller.signal).then((result) => {
        if (!controller.signal.aborted) {
          setHealth(result);
        }
      });
    };
    poll();
    const timer = setInterval(poll, HEALTH_POLL_MS);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [state]);

  const retry = useCallback(() => {
    void commands.retrySidecar();
  }, []);

  return { state, health, retry };
}
