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

const NETWORK =
  /ECONNREFUSED|ECONNRESET|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|fetch failed|network|socket|timed? ?out|connection error/i;

function statusOf(error: unknown): number | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  const record = error as Record<string, unknown>;
  const status =
    record.status ??
    record.statusCode ??
    (record.response as Record<string, unknown> | undefined)?.status;
  if (typeof status === "number") {
    return status;
  }
  const match = /\b(401|403|429|5\d\d)\b/.exec(String(record.message ?? ""));
  return match === null ? null : Number(match[1]);
}

/** Turns anything a run can throw into a failure the user can act on. */
export function toAgentError(error: unknown): AgentError {
  if (error instanceof AgentError) {
    return error;
  }
  const status = statusOf(error);
  const detail = error instanceof Error ? error.message : String(error);
  const options = { cause: error };
  if (status === 401 || status === 403) {
    return new AgentError(
      "auth",
      "The provider rejected the API key. Check the key in Settings > Provider.",
      options,
    );
  }
  if (status === 429) {
    return new AgentError(
      "rateLimited",
      "The provider is rate limiting requests or the account is out of credit. Try again in a moment.",
      options,
    );
  }
  if (NETWORK.test(detail) || NETWORK.test(String((error as { cause?: unknown })?.cause ?? ""))) {
    return new AgentError(
      "network",
      "Could not reach the model provider. Check the internet connection, or that the local runtime is running.",
      options,
    );
  }
  if (status !== null) {
    return new AgentError(
      "provider",
      `The provider returned an error (${status}). Try again later.`,
      options,
    );
  }
  return new AgentError("internal", `The agent hit an unexpected error: ${detail}`, options);
}
