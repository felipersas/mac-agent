import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { type HostMessage, parseHostLine } from "@mac-agent/shared";

export interface ControlChannelHandlers {
  readonly onMessage: (message: HostMessage) => void;
  readonly onInvalid: (reason: string) => void;
  /** The host closed the pipe, which also happens when the host process dies. */
  readonly onClose: () => void;
}

export function startControlChannel(input: Readable, handlers: ControlChannelHandlers): void {
  const lines = createInterface({ input, crlfDelay: Number.POSITIVE_INFINITY });
  lines.on("line", (line) => {
    if (line.trim().length === 0) {
      return;
    }
    const result = parseHostLine(line);
    if (result.ok) {
      handlers.onMessage(result.data);
    } else {
      handlers.onInvalid(result.error);
    }
  });
  lines.on("close", handlers.onClose);
}
