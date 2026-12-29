import { useLayoutEffect, useRef, useState } from "react";
import { ChevronDown, ChevronUp, Search, X } from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import type { FormController } from "@/lib/pages/use-form";
import { Highlight } from "./Inbox";
import { agentName, time, type Hit } from "./model";

export function FindInChat({
  form,
  matches,
  error,
  searching,
  close,
  jump,
  members,
}: {
  form: FormController;
  matches: Hit[];
  error?: string;
  searching: boolean;
  close: () => void;
  jump: (position: number) => void;
  members: Map<string, string>;
}) {
  const field = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(-1);
  const q = String(form.values.find).trim();
  const selected = matches[index];
  useLayoutEffect(() => {
    field.current?.querySelector("input")?.focus();
  }, []);
  useLayoutEffect(() => setIndex(-1), [q]);
  const select = (step: number) => {
    if (!matches.length) return;
    const next =
      index < 0 && step < 0 ? matches.length - 1 : (index + step + matches.length) % matches.length;
    setIndex(next);
    jump(matches[next].seq);
  };
  return (
    <div
      className="im-find-chat"
      ref={field}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (event.key === "Escape") close();
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          select(event.shiftKey ? -1 : 1);
        }
      }}
    >
      <div>
        <Search size={15} />
        <SemanticControl
          field={form.view.params.properties.find}
          value={form.values.find}
          change={(find) => form.change({ find })}
        />
        <small role="status">
          {!q
            ? ""
            : searching
              ? "Searching…"
              : matches.length
                ? (selected ? index + 1 + " / " : "") + matches.length
                : "No matches"}
        </small>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Previous match"
          disabled={!matches.length}
          onClick={() => select(-1)}
        >
          <ChevronUp />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label="Next match"
          disabled={!matches.length}
          onClick={() => select(1)}
        >
          <ChevronDown />
        </Button>
        <Button size="icon-xs" variant="ghost" aria-label="Close search" onClick={close}>
          <X />
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!selected && matches.length > 0 && (
        <section aria-label="Matches in this chat">
          {matches.map((hit, i) => (
            <Button
              className="im-hit"
              variant="ghost"
              key={hit.id}
              onClick={() => {
                setIndex(i);
                jump(hit.seq);
                field.current?.querySelector("input")?.focus();
              }}
            >
              <strong>
                {hit.identity === "agent"
                  ? agentName(hit.agent)
                  : (members.get(hit.senderId) ?? hit.senderId)}
              </strong>
              <time>{time(hit.sentAt, true)}</time>
              <span>
                <Highlight text={hit.snippet || hit.fileName || ""} q={q} />
              </span>
            </Button>
          ))}
        </section>
      )}
    </div>
  );
}
