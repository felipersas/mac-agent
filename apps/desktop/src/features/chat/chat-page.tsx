import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { Page } from "@/components/page.tsx";
import { EmptyState, ErrorState, LoadingState } from "@/components/state.tsx";
import { agentApi } from "@/lib/agent-client.ts";
import { errorMessage } from "@/lib/ipc.ts";
import { Composer } from "./composer.tsx";
import { ExchangeView } from "./exchange.tsx";
import { useAsk, useCreateThread, useExchanges, useProviderStatus, useThreads } from "./queries.ts";
import { useChatStore } from "./store.ts";
import { ThreadList } from "./thread-list.tsx";
import { TracePanel } from "./trace-panel.tsx";

export const SUGGESTED_QUESTIONS = [
  "What is using the most CPU and memory right now?",
  "Why was my Mac slow in the last hour?",
  "What used the most energy today?",
  "Which login items appeared in the last 7 days?",
] as const;

function Conversation({ threadId }: { threadId: string }) {
  const exchanges = useExchanges(threadId);
  const provider = useProviderStatus();
  const ask = useAsk(threadId);
  const bottom = useRef<HTMLDivElement>(null);
  const count = exchanges.data?.length ?? 0;
  // biome-ignore lint/correctness/useExhaustiveDependencies: scroll when an exchange is added.
  useEffect(() => bottom.current?.scrollIntoView({ block: "end" }), [count]);

  const running = exchanges.data?.find((exchange) => exchange.run.status === "running");
  const unusable = provider.data !== undefined && !provider.data.usable;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        {exchanges.isPending ? <LoadingState label="Loading conversation" /> : null}
        {exchanges.isError ? (
          <ErrorState title="Could not load this conversation">
            {errorMessage(exchanges.error)}
          </ErrorState>
        ) : null}
        {unusable ? (
          <EmptyState title="The agent needs a model">
            {provider.data?.reason} Choose a provider and add a key, or use a local model.{" "}
            <Link to="/settings" className="text-brand hover:underline">
              Open provider settings
            </Link>
          </EmptyState>
        ) : count === 0 && exchanges.isSuccess ? (
          <EmptyState title="Ask about this Mac">
            <ul className="mt-2 flex flex-col gap-1">
              {SUGGESTED_QUESTIONS.map((question) => (
                <li key={question}>
                  <button
                    type="button"
                    className="w-full rounded-md border bg-surface-1 px-3 py-1.5 text-left text-text hover:bg-surface-2"
                    onClick={() => ask.mutate(question)}
                  >
                    {question}
                  </button>
                </li>
              ))}
            </ul>
          </EmptyState>
        ) : null}
        {exchanges.data?.map((exchange) => (
          <ExchangeView
            key={exchange.run.id}
            exchange={exchange}
            threadId={threadId}
            onAsk={ask.mutate}
          />
        ))}
        {ask.isError ? (
          <ErrorState title="Could not send the message">{errorMessage(ask.error)}</ErrorState>
        ) : null}
        <div ref={bottom} />
      </div>
      <Composer
        provider={provider.data}
        running={running !== undefined}
        disabled={unusable || ask.isPending}
        onAsk={ask.mutate}
        onInvestigate={(input) => ask.mutate({ input, mode: "investigate" })}
        onStop={() => {
          if (running !== undefined) {
            void agentApi.cancelRun(running.run.id);
          }
        }}
      />
    </div>
  );
}

/** Conversations with the agent, with the steps of any answer one click away. */
export function ChatPage() {
  const search = useSearch({ from: "/chat" });
  const navigate = useNavigate();
  const threads = useThreads();
  const create = useCreateThread();
  const tracedRunId = useChatStore((state) => state.tracedRunId);
  const select = (thread: string | undefined) =>
    void navigate({ to: "/chat", search: thread === undefined ? {} : { thread } });

  const selected = threads.data?.find((thread) => thread.id === search.thread) ?? threads.data?.[0];

  return (
    <Page title="Chat" flush>
      {threads.isPending ? <LoadingState label="Loading conversations" /> : null}
      {threads.isError ? (
        <ErrorState title="The agent is not available">
          {errorMessage(threads.error)} Non-agent screens keep working; check the agent status in
          the sidebar.
        </ErrorState>
      ) : null}
      {threads.data === undefined ? null : (
        <div className="flex h-full">
          <ThreadList threads={threads.data} selectedId={selected?.id} onSelect={select} />
          {selected === undefined ? (
            <EmptyState title="No conversations yet" className="flex-1">
              <button
                type="button"
                className="text-brand hover:underline"
                onClick={() =>
                  create.mutate(undefined, { onSuccess: (thread) => select(thread.id) })
                }
              >
                Start a conversation
              </button>
            </EmptyState>
          ) : (
            <Conversation key={selected.id} threadId={selected.id} />
          )}
          {tracedRunId === null ? null : (
            <TracePanel key={tracedRunId} runId={tracedRunId} threadId={selected?.id} />
          )}
        </div>
      )}
    </Page>
  );
}
