import {
  AIMessage,
  type BaseMessage,
  type MessageContent,
  RemoveMessage,
  ToolMessage,
} from "@langchain/core/messages";

/** The text of a message, whether its content is a string or content blocks. */
export function textOf(content: MessageContent): string {
  if (typeof content === "string") {
    return content;
  }
  return content
    .map((block) => (block.type === "text" && typeof block.text === "string" ? block.text : ""))
    .join("");
}

/** The tool calls of the last message, if it is a model reply that made any. */
export function pendingToolCalls(messages: readonly BaseMessage[]) {
  const last = messages.at(-1);
  return last !== undefined && AIMessage.isInstance(last) ? (last.tool_calls ?? []) : [];
}

/** Messages in a plain form, for storing exactly what a provider received. */
export function describeMessages(messages: readonly BaseMessage[]): unknown[] {
  return messages.map((message) => ({
    role: message.getType(),
    content: message.content,
    ...(AIMessage.isInstance(message) && (message.tool_calls?.length ?? 0) > 0
      ? { toolCalls: message.tool_calls?.map(({ id, name, args }) => ({ id, name, args })) }
      : {}),
    ...(ToolMessage.isInstance(message) ? { toolCallId: message.tool_call_id } : {}),
  }));
}

/**
 * Removals for tool calls that never got a result (a cancelled or failed
 * run). Providers reject a history in which a call has no answer.
 */
export function removeDanglingToolCalls(messages: readonly BaseMessage[]): RemoveMessage[] {
  const answered = new Set(
    messages.filter((m) => ToolMessage.isInstance(m)).map((m) => (m as ToolMessage).tool_call_id),
  );
  const removals: RemoveMessage[] = [];
  for (const message of messages) {
    if (!AIMessage.isInstance(message) || message.id === undefined) {
      continue;
    }
    const calls = message.tool_calls ?? [];
    if (
      calls.length === 0 ||
      calls.every((call) => call.id !== undefined && answered.has(call.id))
    ) {
      continue;
    }
    removals.push(new RemoveMessage({ id: message.id }));
    const ids = new Set(calls.map((call) => call.id));
    for (const result of messages) {
      if (
        ToolMessage.isInstance(result) &&
        ids.has(result.tool_call_id) &&
        result.id !== undefined
      ) {
        removals.push(new RemoveMessage({ id: result.id }));
      }
    }
  }
  return removals;
}
