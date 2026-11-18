import { isLocalProvider, PROVIDER_DEFAULTS, type ProviderStatus } from "@mac-agent/shared";
import { type FormEvent, type KeyboardEvent, useState } from "react";
import { Button } from "@/components/ui/button.tsx";

/** Where what the user types goes, stated next to the input. */
export function destinationNote(status: ProviderStatus | undefined): string {
  const provider = status?.settings?.provider;
  if (provider === undefined) {
    return "";
  }
  return isLocalProvider(provider)
    ? "Your messages stay on this Mac (local model)."
    : `Your messages are sent to ${PROVIDER_DEFAULTS[provider].label} as you type them.`;
}

export function Composer(props: {
  provider: ProviderStatus | undefined;
  running: boolean;
  disabled: boolean;
  onAsk: (input: string) => void;
  onStop: () => void;
}) {
  const [text, setText] = useState("");
  const send = () => {
    const input = text.trim();
    if (input !== "" && !props.running && !props.disabled) {
      props.onAsk(input);
      setText("");
    }
  };
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    send();
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      send();
    }
  };
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-1 border-t p-3">
      <div className="flex items-end gap-2">
        <textarea
          aria-label="Message"
          rows={2}
          value={text}
          disabled={props.disabled}
          placeholder="Ask about this Mac…"
          onChange={(event) => setText(event.target.value)}
          onKeyDown={onKeyDown}
          className="min-h-14 flex-1 resize-none rounded-md border bg-bg px-2 py-1.5 placeholder:text-text-muted disabled:opacity-50"
        />
        {props.running ? (
          <Button type="button" variant="outline" size="sm" onClick={props.onStop}>
            Stop
          </Button>
        ) : (
          <Button type="submit" size="sm" disabled={props.disabled || text.trim() === ""}>
            Send
          </Button>
        )}
      </div>
      <p className="text-text-muted text-xs">{destinationNote(props.provider)}</p>
    </form>
  );
}
