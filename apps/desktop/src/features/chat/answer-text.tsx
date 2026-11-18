import type { Answer } from "@mac-agent/shared";
import Markdown from "react-markdown";

const CITATION = /\[((?:ev_\d+)(?:\s*,\s*ev_\d+)*)\]/g;
const EVIDENCE_LINK = "#evidence-";

/** Turns `[ev_1, ev_2]` into one markdown link per evidence id. */
export function linkCitations(text: string): string {
  return text.replace(CITATION, (_match, ids: string) =>
    ids
      .split(",")
      .map((id) => `[${id.trim()}](${EVIDENCE_LINK}${id.trim()})`)
      .join(" "),
  );
}

/**
 * An answer as markdown. Citations become chips that open the cited tool
 * result in the trace panel, so every number can be checked.
 */
export function AnswerText(props: {
  text: string;
  citations?: Answer["citations"];
  onCite?: (evidenceId: string) => void;
}) {
  const known = new Set(
    (props.citations ?? []).filter((citation) => citation.known).map((c) => c.evidenceId),
  );
  return (
    <div className="flex flex-col gap-2 leading-relaxed [&_code]:font-mono [&_code]:text-xs [&_li]:ml-4 [&_ol]:list-decimal [&_ul]:list-disc">
      <Markdown
        components={{
          a({ href, children }) {
            if (href?.startsWith(EVIDENCE_LINK) !== true) {
              // Model output is untrusted: links are shown, never followed.
              return <span className="underline">{children}</span>;
            }
            const id = href.slice(EVIDENCE_LINK.length);
            const valid = props.citations === undefined || known.has(id);
            return (
              <button
                type="button"
                disabled={!valid || props.onCite === undefined}
                title={
                  valid ? "Show the data behind this claim" : "This citation matches no tool result"
                }
                onClick={() => props.onCite?.(id)}
                className="mx-0.5 rounded-sm border bg-surface-2 px-1 font-mono text-text-muted text-xs hover:text-text disabled:line-through"
              >
                {id.replace("ev_", "")}
              </button>
            );
          },
        }}
      >
        {linkCitations(props.text)}
      </Markdown>
    </div>
  );
}
