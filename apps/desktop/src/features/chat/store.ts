import type { RunEvent } from "@mac-agent/shared";
import { create } from "zustand";
import { emptyRun, type RunView, reduceRun } from "./run-view.ts";

interface ChatState {
  /** Runs whose events have been received, live or replayed. */
  readonly runs: Readonly<Record<string, RunView>>;
  /** The run shown in the trace panel. */
  readonly tracedRunId: string | null;
  /** The evidence a citation chip pointed at, highlighted in the trace. */
  readonly focusedEvidence: string | null;
  readonly applyEvent: (event: RunEvent) => void;
  readonly trace: (runId: string | null, evidenceId?: string | null) => void;
}

/** View state of the chat, reduced from run event streams. */
export const useChatStore = create<ChatState>()((set) => ({
  runs: {},
  tracedRunId: null,
  focusedEvidence: null,
  applyEvent: (event) =>
    set((state) => ({
      runs: {
        ...state.runs,
        [event.runId]: reduceRun(state.runs[event.runId] ?? emptyRun(event.runId), event),
      },
    })),
  trace: (runId, evidenceId = null) => set({ tracedRunId: runId, focusedEvidence: evidenceId }),
}));
