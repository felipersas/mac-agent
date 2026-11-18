import type { FailureCode } from "@mac-agent/shared";

/** A failure with a reason the user can read and act on. */
export class AgentError extends Error {
  readonly code: FailureCode;

  constructor(code: FailureCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "AgentError";
    this.code = code;
  }
}

export function isAbortError(error: unknown): boolean {
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError" || /abort/i.test(error.message))
  );
}
