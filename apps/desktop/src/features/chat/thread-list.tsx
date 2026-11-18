import type { Thread } from "@mac-agent/shared";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button.tsx";
import { cn } from "@/lib/utils.ts";
import { useCreateThread, useDeleteThread, useRenameThread } from "./queries.ts";

function ThreadRow(props: {
  thread: Thread;
  selected: boolean;
  onSelect: () => void;
  onDeleted: () => void;
}) {
  const { thread } = props;
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(thread.title);
  const rename = useRenameThread();
  const remove = useDeleteThread();

  const save = (event: FormEvent) => {
    event.preventDefault();
    const next = title.trim();
    if (next !== "" && next !== thread.title) {
      rename.mutate({ id: thread.id, title: next });
    }
    setEditing(false);
  };

  if (editing) {
    return (
      <form onSubmit={save} className="px-1">
        <input
          aria-label="Conversation name"
          // biome-ignore lint/a11y/noAutofocus: the user just asked to rename this row.
          autoFocus
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          onBlur={save}
          className="h-7 w-full rounded-md border bg-bg px-2"
        />
      </form>
    );
  }
  return (
    <div
      className={cn(
        "group flex h-7 items-center rounded-md pr-1 hover:bg-surface-2",
        props.selected && "bg-surface-3",
      )}
    >
      <button
        type="button"
        aria-current={props.selected ? "true" : undefined}
        onClick={props.onSelect}
        className="min-w-0 flex-1 truncate px-2 text-left"
      >
        {thread.title}
      </button>
      <button
        type="button"
        aria-label={`Rename ${thread.title}`}
        onClick={() => setEditing(true)}
        className="p-1 text-text-muted opacity-0 hover:text-text focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Pencil aria-hidden="true" className="size-3" />
      </button>
      <button
        type="button"
        aria-label={`Delete ${thread.title}`}
        onClick={() => remove.mutate(thread.id, { onSuccess: props.onDeleted })}
        className="p-1 text-text-muted opacity-0 hover:text-crit focus-visible:opacity-100 group-hover:opacity-100"
      >
        <Trash2 aria-hidden="true" className="size-3" />
      </button>
    </div>
  );
}

/** Conversations: start a new one, return to an old one, rename, delete. */
export function ThreadList(props: {
  threads: readonly Thread[];
  selectedId: string | undefined;
  onSelect: (threadId: string | undefined) => void;
}) {
  const create = useCreateThread();
  return (
    <nav aria-label="Conversations" className="flex w-52 shrink-0 flex-col gap-1 border-r p-2">
      <Button
        size="sm"
        variant="outline"
        className="h-7 justify-start"
        disabled={create.isPending}
        onClick={() =>
          create.mutate(undefined, { onSuccess: (thread) => props.onSelect(thread.id) })
        }
      >
        <Plus aria-hidden="true" />
        New conversation
      </Button>
      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto">
        {props.threads.map((thread) => (
          <ThreadRow
            key={thread.id}
            thread={thread}
            selected={thread.id === props.selectedId}
            onSelect={() => props.onSelect(thread.id)}
            onDeleted={() => {
              if (thread.id === props.selectedId) {
                props.onSelect(undefined);
              }
            }}
          />
        ))}
      </div>
    </nav>
  );
}
