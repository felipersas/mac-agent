import assert from "node:assert/strict";
import { HumanMessage } from "@langchain/core/messages";
import { Annotation, END, MessagesAnnotation, START, StateGraph } from "@langchain/langgraph";
import type { SqlDriver } from "./sql/driver.ts";
import { SqliteCheckpointer } from "./sqlite-checkpointer.ts";

/**
 * Checks the checkpointer through a real graph, on whichever SQLite driver is
 * given. Runs under Vitest (Node) and under Bun.
 */
export async function checkCheckpointer(
  open: () => SqlDriver,
  reopen: () => SqlDriver,
): Promise<void> {
  const State = Annotation.Root({
    ...MessagesAnnotation.spec,
    turns: Annotation<number>({ reducer: (a, b) => a + b, default: () => 0 }),
  });
  const build = (db: SqlDriver) =>
    new StateGraph(State)
      .addNode("count", () => ({ turns: 1 }))
      .addEdge(START, "count")
      .addEdge("count", END)
      .compile({ checkpointer: new SqliteCheckpointer(db) });

  const config = { configurable: { thread_id: "t1" } };
  const first = build(open());
  await first.invoke({ messages: [new HumanMessage("one")] }, config);
  await first.invoke({ messages: [new HumanMessage("two")] }, config);
  await first.invoke(
    { messages: [new HumanMessage("other")] },
    { configurable: { thread_id: "t2" } },
  );

  // A new graph over the same file continues the thread.
  const db = reopen();
  const second = build(db);
  const state = await second.getState(config);
  assert.equal(state.values.turns, 2);
  assert.deepEqual(
    state.values.messages.map((message: HumanMessage) => message.content),
    ["one", "two"],
  );
  const after = await second.invoke({ messages: [new HumanMessage("three")] }, config);
  assert.equal(after.turns, 3);
  assert.equal(after.messages.length, 3);

  const saver = new SqliteCheckpointer(db);
  const history = [];
  for await (const tuple of saver.list(config, { limit: 3 })) {
    history.push(tuple);
  }
  assert.equal(history.length, 3);
  assert.ok((history[0]?.checkpoint.id ?? "") > (history[1]?.checkpoint.id ?? ""));
  assert.ok(history[0]?.parentConfig !== undefined);

  await saver.deleteThread("t1");
  assert.equal(await saver.getTuple(config), undefined);
  assert.notEqual(await saver.getTuple({ configurable: { thread_id: "t2" } }), undefined);
}
