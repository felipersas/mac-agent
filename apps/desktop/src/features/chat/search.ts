/** The open conversation lives in the URL, so it survives navigation. */
export interface ChatSearch {
  thread?: string;
}

export function parseChatSearch(raw: Record<string, unknown>): ChatSearch {
  return typeof raw.thread === "string" && raw.thread !== "" ? { thread: raw.thread } : {};
}
