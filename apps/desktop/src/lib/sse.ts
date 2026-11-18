/**
 * Incremental parser for a `text/event-stream` body read through `fetch`
 * (EventSource cannot send the bearer token). Feed it chunks as they arrive;
 * it calls `onData` once per complete event with its `data` payload.
 */
export function createSseParser(onData: (data: string) => void): { push(chunk: string): void } {
  let buffer = "";
  return {
    push(chunk) {
      buffer += chunk.replaceAll("\r\n", "\n");
      let end = buffer.indexOf("\n\n");
      while (end !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = block
          .split("\n")
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).replace(/^ /, ""))
          .join("\n");
        if (data !== "") {
          onData(data);
        }
        end = buffer.indexOf("\n\n");
      }
    },
  };
}
