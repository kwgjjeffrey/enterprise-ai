import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, CloudOff, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useOfficeDraft } from "@/lib/office-draft";
import { backUpInput, type FirstInput } from "./opening";

export type Creation = {
  key: string;
  title: string;
  cancel: AbortController;
  error?: string;
  ready?: { path: string; enter: (input: FirstInput) => void };
};

export function FirstPage({
  creation,
  userId,
  text,
  change,
  retry,
  back,
}: {
  creation: Creation;
  userId: string;
  text: string;
  change: (text: string) => void;
  retry: () => void;
  back: () => void;
}) {
  const field = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  const [composing, setComposing] = useState(false);
  const composition = useRef(0);
  const [unsafe, setUnsafe] = useState(false);
  const destination = useRef("");
  const keeps = useCallback((path: string) => path === destination.current, []);
  useOfficeDraft(Boolean(text), keeps);
  useLayoutEffect(() => {
    const node = field.current!;
    node.focus({ preventScroll: true });
    node.setSelectionRange(node.value.length, node.value.length);
  }, []);
  useLayoutEffect(() => {
    const node = field.current;
    const ready = creation.ready;
    if (!node || !ready || composing || creation.cancel.signal.aborted) return;
    destination.current = ready.path;
    ready.enter({
      key: creation.key,
      text: node.value,
      start: node.selectionStart,
      end: node.selectionEnd,
      backward: node.selectionDirection === "backward",
      scroll: scroll.current?.scrollTop ?? 0,
    });
  }, [creation, composing]);
  return (
    <div
      className="docs-app docs-editor"
      onKeyDown={(event) => {
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
          event.preventDefault();
          if (creation.error) retry();
        }
      }}
    >
      <div className="docs-document-bar">
        <Button
          className="docs-back"
          variant="ghost"
          size="icon-sm"
          aria-label="Back to documents"
          title="Back to documents"
          disabled={unsafe && Boolean(text)}
          onClick={back}
        >
          <ArrowLeft size={17} />
        </Button>
        <span role="status" className="docs-save" data-pending="true">
          {creation.error ? (
            <>
              <CloudOff />
              Unsaved
            </>
          ) : (
            <>
              <LoaderCircle className="animate-spin" />
              Creating…
            </>
          )}
        </span>
      </div>
      {creation.error || unsafe ? (
        <div className="docs-alert" role="alert">
          {creation.error}
          {unsafe && "Draft storage unavailable. Keep this tab open."}
          {creation.error && (
            <Button variant="outline" size="sm" onClick={retry}>
              Retry
            </Button>
          )}
        </div>
      ) : (
        <div className="docs-first-tools" aria-hidden="true" />
      )}
      <div className="docs-canvas">
        <div className="docs-scroll" ref={scroll}>
          <article className="docs-paper">
            <h1>{creation.title}</h1>
            <Textarea
              ref={field}
              className="docs-instant"
              aria-label="Document content"
              placeholder="Start writing or type / for blocks"
              spellCheck
              value={text}
              maxLength={1048576}
              onChange={(event: React.ChangeEvent<HTMLTextAreaElement>) => {
                const value = event.currentTarget.value;
                setUnsafe(!backUpInput(userId, creation.key, value));
                change(value);
              }}
              onCompositionStart={() => {
                composition.current++;
                setComposing(true);
              }}
              onCompositionEnd={() => {
                const version = composition.current;
                requestAnimationFrame(() => {
                  if (version === composition.current) setComposing(false);
                });
              }}
            />
          </article>
        </div>
      </div>
    </div>
  );
}
