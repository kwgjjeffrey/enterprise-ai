import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy, Info } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Collapsible } from "@base-ui/react/collapsible";
import { ApiError } from "@/lib/api";
import type { ObjectData, ReferenceSpan, SemanticObject } from "./semantic-objects";
import { resolveDraft, type ReadSnapshot, type Snapshot } from "./reference-snapshot";
import { ReferenceContent } from "./ReferenceContent";

type Target = { draft: SemanticObject; label: string } | {
  span: ReferenceSpan;
  text: string;
  snapshot?: Snapshot;
  readSnapshot?: ReadSnapshot;
};
type Selection = { target: Target; trigger: HTMLElement };
const Inspect = createContext<(entry: Selection) => void>(() => {});
const nameOf = (target: Target) => "draft" in target ? target.label : target.span.name;
const pathOf = (target: Target) => "draft" in target ? target.draft.path : target.span.path;

export function ReferenceButton({target}: {target: Target}) {
  const inspect = useContext(Inspect);
  const name = nameOf(target);
  const draft = "draft" in target;
  const path = pathOf(target);
  return <Button type="button" variant="ghost" size="xs"
    className={draft ? "prompt-reference" : "prompt-sent-object"}
    title={draft ? "Preview what the agent will receive" : "View context for this message"}
    aria-label={draft && target.draft.type === "asset" ?
      "Semantic asset: " + decodeURIComponent(path.slice("sem://assets/".length)) : name}
    aria-haspopup="dialog"
    onMouseDownCapture={e => { if (draft) { e.preventDefault(); e.stopPropagation(); } }}
    onKeyDown={e => { if (e.key === "Enter" || e.key === " ") e.stopPropagation(); }}
    onClick={e => { e.stopPropagation(); inspect({target, trigger: e.currentTarget}); }}>
    <span className="truncate">@{name}</span><Info className="size-3 opacity-70" aria-hidden="true" />
  </Button>;
}

// One dialog outside the contenteditable. Opening a reference must never
// submit the composer, change the editor selection or navigate the page.
export function ReferenceInspector({children, readable}: {children: ReactNode; readable: {current: boolean}}) {
  const [selection, setSelection] = useState<Selection | null>(null);
  const focus = useRef<HTMLElement | null>(null);
  return <Inspect.Provider value={entry => {
    focus.current = "draft" in entry.target
      ? entry.trigger.closest<HTMLElement>('[contenteditable="true"]') ?? entry.trigger
      : entry.trigger;
    setSelection(entry);
  }}>
    {children}
    <Dialog open={Boolean(selection)} onOpenChange={(open: boolean) => { if (!open) setSelection(null); }}>
      <DialogContent finalFocus={focus} className="reference-inspector">
        {selection && <InspectorBody target={selection.target} readable={readable.current} />}
      </DialogContent>
    </Dialog>
  </Inspect.Provider>;
}

type Result = {data: ObjectData; reading?: string; page?: string | null} | {error: string; retry?: boolean};
async function load(target: Target, signal: AbortSignal, readable: boolean): Promise<Result> {
  if ("draft" in target) {
    const draft = await resolveDraft([{offset: 0, object: target.draft}], signal, readable);
    return {data: draft.references[0], reading: draft.readings?.[0].text as string | undefined};
  }
  const {inline, slot, path} = target.span;
  if (inline) return {data: inline, reading: inline.type === "agentText" ? String(inline.text) : undefined};
  const result = target.snapshot ?? await target.readSnapshot?.(signal);
  const data = result?.references[slot];
  if (!data || data.path !== path || typeof data.type !== "string") {
    return {error: "The original contents are unavailable in this history. No current data was loaded."};
  }
  const reading = data.type === "agentText" ? data.text : result?.readings?.[slot].text;
  if (reading !== undefined && (typeof reading !== "string" || !reading.startsWith(path + "\n")))
    return {error: "The original contents are unavailable in this history."};
  return {data, reading: reading as string | undefined, page: result?.page};
}

function InspectorBody({target, readable}: {target: Target; readable: boolean}) {
  const [result, setResult] = useState<Result>();
  const [attempt, retry] = useState(0);
  const draft = "draft" in target;
  useEffect(() => {
    const controller = new AbortController();
    setResult(undefined);
    load(target, controller.signal, readable).then(value => {
      if (!controller.signal.aborted) setResult(value);
    }, error => {
      if (controller.signal.aborted) return;
      if (error instanceof ApiError && [403,404].includes(error.status)) {
        setResult({error: "This reference is no longer available to you."});
      } else if ((error instanceof ApiError && error.status === 409) || (error instanceof Error && error.message.startsWith("A reference changed"))) {
        setResult({error: "This reference changed. Select the original passage again."});
      } else {
        setResult({error: draft ? "Could not check this reference." : "Could not reach the local agent.", retry: true});
      }
    });
    return () => controller.abort();
  }, [target, attempt, draft, readable]);
  return <>
    <DialogHeader className="gap-1 pr-9">
      <DialogTitle className="text-base">{nameOf(target)}</DialogTitle>
      <DialogDescription className="text-sm text-muted-foreground">{draft ? "Preview · Checked again when you send" :
        result && "data" in result ? "Sent with this message" : "Message reference"}</DialogDescription>
    </DialogHeader>
    <div className="reference-body">
      {!result ? <p role="status">{draft ? "Checking reference…" : "Reading original context…"}</p>
        : "error" in result ? <div className="grid justify-items-start gap-3">
          <p role="alert">{result.error}</p>
          <code className="text-xs text-muted-foreground">{pathOf(target)}</code>
          {result.retry && <Button size="sm" variant="outline" onClick={() => retry(attempt + 1)}>Retry</Button>}
        </div>
        : <>
          {result.data.type === "agentText" ? <ReferenceText value={result.reading ?? ""} /> : <ReferenceContent data={result.data} />}
          <DeveloperDetails target={target} data={result.data} reading={result.reading} page={result.page} />
        </>}
    </div>
  </>;
}

function ReferenceText({value}: {value: string}) {
  return <pre tabIndex={0} aria-label="Reference text" className="max-h-80 overflow-auto rounded-lg bg-muted p-3 text-xs leading-relaxed whitespace-pre-wrap">{value}</pre>;
}

function DeveloperDetails({target, data, page, reading}: {target: Target; data: ObjectData; reading?: string; page?: string | null}) {
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState("");
  const draft = "draft" in target;
  const slot = !draft && !target.span.inline ? String(target.span.slot).padStart(2,"0") : null;
  const raw = expanded ? (reading ?? JSON.stringify(data, null, 2)) : "";
  const bytes = expanded ? new TextEncoder().encode(reading ?? JSON.stringify(data)).length : 0;
  async function copy() {
    try {
      await navigator.clipboard.writeText(raw);
      setCopied("Copied");
    } catch {
      setCopied(reading ? "Select the text to copy" : "Select the JSON to copy");
    }
  }
  return <Collapsible.Root open={expanded} onOpenChange={setExpanded} className="min-w-0 border-t pt-3">
    <Collapsible.Trigger render={<Button variant="ghost" size="sm" className="-ml-2" />}>
      Developer details <ChevronDown className={expanded ? "rotate-180" : ""} />
    </Collapsible.Trigger>
    <Collapsible.Panel className="min-w-0">
      {expanded && <div className="mt-3 grid min-w-0 gap-3 text-xs">
        {!draft && <div>
          <h4 className="mb-1 font-medium">{slot ? "User text · turn/start.input" : "User request"}</h4>
          <code className="whitespace-pre-wrap">{target.text}</code>
          {slot && <p className="mt-2 text-muted-foreground">This mention · <code>{JSON.stringify({
            type: "mention", name: target.span.name, path: target.span.path,
          })}</code></p>}
        </div>}
        <div className="min-w-0">
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
            <h4 className="font-medium">{draft ? (reading ? "Text for the agent" : "Preview JSON") : slot ? "Reference · turn/start.additionalContext" : "Reference · Inline in user input"}</h4>
            <Button type="button" variant="ghost" size="xs" onClick={copy}>
              {copied === "Copied" ? <Check /> : <Copy />}<span aria-live="polite">{copied || (reading ? "Copy text" : "Copy JSON")}</span>
            </Button>
          </div>
          {slot && <p className="mb-2 text-muted-foreground">
            <code>enterprise.reference.{slot}</code> · untrusted data · <code>agent.enterprise_reference_{slot}</code>
          </p>}
          <p className="mb-1 text-muted-foreground">{reading ? "Agent text" : "Object JSON"} · {bytes.toLocaleString("en-US")} bytes{!reading && " before formatting"}</p>
          {reading ? (data.type !== "agentText" && <ReferenceText value={raw} />) : <pre tabIndex={0} aria-label="Reference JSON" className="max-h-72 overflow-auto rounded-lg bg-muted p-3 leading-relaxed whitespace-pre-wrap">{raw}</pre>}
        </div>
        {page && <p>Active page · <code>enterprise.page</code> · <code>{page}</code></p>}
      </div>}
    </Collapsible.Panel>
  </Collapsible.Root>;
}
