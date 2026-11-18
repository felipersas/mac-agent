import { describe, expect, it } from "vitest";
import { createSseParser } from "./sse.ts";

describe("createSseParser", () => {
  it("emits one payload per event, whatever the chunk boundaries", () => {
    const seen: string[] = [];
    const parser = createSseParser((data) => seen.push(data));
    const stream =
      'event: a\nid: 1\ndata: {"n":1}\n\nevent: b\r\nid: 2\r\ndata: {"n":2}\r\n\r\n: ping\n\ndata: tail';
    for (const piece of stream.match(/.{1,7}/gs) ?? []) {
      parser.push(piece);
    }
    expect(seen).toEqual(['{"n":1}', '{"n":2}']);
    parser.push("\n\n");
    expect(seen.at(-1)).toBe("tail");
  });

  it("joins multi-line data", () => {
    const seen: string[] = [];
    createSseParser((data) => seen.push(data)).push("data: one\ndata: two\n\n");
    expect(seen).toEqual(["one\ntwo"]);
  });
});
