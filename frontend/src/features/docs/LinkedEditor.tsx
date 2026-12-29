import { useCallback, useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { notifyOfficeChange } from "@/lib/office-events";
import type { EmbeddedForm } from "@/lib/pages/use-form";
import type { PageInvocation, PageRequest, PageResult } from "../chat/page-bridge";
import { TaskEditor, Workbook } from "@/screens";
import { workbookPage } from "../sheets/schema";
import { taskListPage } from "../task-lists/schema";
import { checkBlock, previewBlocks, type BlockKind } from "./blocks";

const native = {
  spreadsheet: {
    page: workbookPage,
    fields: ["range", "tabId"],
    actions: [
      "save",
      "paste",
      "clear",
      "fill",
      "style",
      "sortAscending",
      "sortDescending",
      "rename",
      "addTab",
      "renameTab",
      "deleteTab",
    ],
  },
  taskList: {
    page: taskListPage,
    fields: ["q", "taskId", "filter", "sort", "direction", "group"],
    actions: [
      "add_task",
      "update_task",
      "remove_task",
      "add_field",
      "update_field",
      "rename_list",
      "field_search",
    ],
  },
};

// Preview and expanded presentations use the native page binding. A block
// never registers its handler as the current browser page.
function linkedEditor(kind: keyof typeof native, id: string, presentation: EmbeddedForm["presentation"]) {
  type Handle = Parameters<EmbeddedForm["bind"]>[0];
  let handler: Handle | undefined;
  let wake: (() => void) | undefined;
  const lifetime = new AbortController();
  const embedded: EmbeddedForm = {
    id,
    presentation,
    busy: false,
    bind(next) {
      handler = next;
      wake?.();
      return () => {
        if (handler === next) handler = undefined;
      };
    },
  };
  async function dispatch(request: PageRequest, check: () => void): Promise<PageResult> {
    const signal = AbortSignal.any([lifetime.signal, AbortSignal.timeout(9500)]);
    if (!handler) {
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(new Error("The source could not be opened. Try again."));
        wake = () => {
          signal.removeEventListener("abort", abort);
          resolve();
        };
        signal.addEventListener("abort", abort, { once: true });
      });
      wake = undefined;
    }
    if (!handler || signal.aborted)
      throw Error("The source is no longer available. Read the document again.");
    check();
    if (embedded.busy) throw Error("Finish the open edit before changing this block.");
    embedded.validate = check;
    try {
      return await handler(request, signal);
    } finally {
      embedded.validate = undefined;
    }
  }
  return { kind, embedded, dispatch, destroy: () => lifetime.abort() };
}

type Source = ReturnType<typeof linkedEditor>;

function useSource(presentation: EmbeddedForm["presentation"]) {
  const [source, setSource] = useState<Source>();
  const current = useRef(source);
  useEffect(() => () => current.current?.destroy(), []);

  function matches(kind: Source["kind"], id: string) {
    return current.current?.kind === kind && current.current.embedded.id === id;
  }
  const release = useCallback(() => {
    const previous = current.current;
    // Only an expanded form can hold a human draft. A failed background
    // save must allow Open to recover the workbook through its journal.
    if (presentation === "expanded" && previous?.embedded.busy)
      throw Error("Finish editing the source before closing it.");
    previous?.destroy();
    current.current = undefined;
    setSource(undefined);
    return { id: previous?.embedded.id ?? "" };
  }, [presentation]);

  function select(kind: Source["kind"], id: string) {
    if (!matches(kind, id)) {
      if (current.current) release();
      current.current = linkedEditor(kind, id, presentation);
      setSource(current.current);
    }
    return current.current!;
  }
  return { source, matches, release, select };
}

function NativeEditor({ source, userId }: { source: Source; userId: string }) {
  const Component = source.kind === "spreadsheet" ? Workbook : TaskEditor;
  const { embedded } = source;
  return <Component key={embedded.id} id={embedded.id} userId={userId} embedded={embedded} />;
}

export function useLinkedEditor(editor: Editor | null, userId: string) {
  const expanded = useSource("expanded");
  const preview = useSource("preview");
  const source = expanded.source;
  useEffect(() => {
    const target = preview.source;
    if (!editor || !target) return;
    const releaseRemoved = () => {
      if (!previewBlocks(editor).some((b) => b.kind === target.kind && b.sourceId === target.embedded.id))
        preview.release();
    };
    editor.on("update", releaseRemoved);
    return () => {
      editor.off("update", releaseRemoved);
    };
  }, [editor, preview.source, preview.release]);

  const trigger = useRef<HTMLElement | null>(null);
  const [warning, setWarning] = useState("");
  function dismiss() {
    expanded.release();
    const back = trigger.current;
    if (back)
      requestAnimationFrame(() => {
        if (back.isConnected) back.focus({ preventScroll: true });
      });
    trigger.current = null;
    setWarning("");
  }
  async function invoke(write: boolean, values: Record<string, unknown>, invocation?: PageInvocation) {
    const kind = values.blockKind as BlockKind,
      sourceId = String(values.sourceId);
    if (!editor || (kind !== "spreadsheet" && kind !== "taskList"))
      throw Error("Choose a spreadsheet or task list in the document.");
    const check = () => checkBlock(editor, { kind, sourceId }, Number(values.blockPosition));
    check();
    const { page, fields, actions } = native[kind];
    const assigned = invocation?.assigned;
    if (
      assigned &&
      !["blockKind", "sourceId", "blockPosition", ...(write ? ["blockParams"] : [])].every((k) =>
        assigned.includes(k),
      )
    )
      throw Error("Specify the current block kind, source ID and position with each request.");
    const options =
      !assigned || assigned.includes("blockParams")
        ? ((values.blockParams as Record<string, unknown>[])[0] ?? {})
        : {};
    const { action, ...args } = options;
    if (
      "id" in args ||
      "submit" in args ||
      (write
        ? typeof action !== "string" || !actions.includes(action)
        : action !== undefined || Object.keys(args).some((key) => !fields.includes(key)))
    )
      throw Error("Use the parameters and action for this type of block.");
    if (write) {
      const required = page.views.main.actions![String(action)].requires ?? [];
      if (
        required.some((key) => !Object.hasOwn(args, key)) ||
        (kind === "spreadsheet" &&
          ((action === "save" && !Object.hasOwn(args, "input")) ||
            (["save", "clear", "paste", "style", "fill", "sortAscending", "sortDescending"].includes(
              String(action),
            ) &&
              !args.range) ||
            (["deleteTab", "renameTab"].includes(String(action)) && !args.tabId)))
      )
        throw Error("Include the target and all required fields for this change.");
    }
    // Only the person's Open button expands a block. A page request shares
    // that form when it targets the same file, including its busy guard.
    // A different file must never replace the person's dialog or draft.
    const expand = !invocation;
    if (expand && preview.matches(kind, sourceId)) preview.release();
    const slot = expand || expanded.matches(kind, sourceId) ? expanded : preview;
    const current = slot.select(kind, sourceId);
    const params = { ...options, id: sourceId };
    if (expand) setWarning("");
    const result = await current.dispatch(
      {
        asset_path: page.asset_path,
        view: "main",
        method: "apply_params",
        params,
        target: { origin: location.origin, route: page.invocation.route, handler: page.invocation.handler },
        invocation: { ...invocation, assigned: Object.keys(params) },
      },
      check,
    );
    if (!result.ok) {
      if (slot === preview) preview.release();
      throw Error(result.error.message);
    }
    if (!write) check();
    if (write && action !== "field_search") {
      if (result.phase !== "executed") throw Error("The source did not confirm the change.");
      notifyOfficeChange(kind === "spreadsheet" ? "sheets" : "tasks", sourceId);
    }
    return { sourceId, data: result.phase === "executed" ? result.result : result.state };
  }
  const dialog = source && (
    <Dialog
      open
      onOpenChange={(open: boolean) => {
        if (!open) {
          try {
            dismiss();
          } catch (e) {
            setWarning((e as Error).message);
          }
        }
      }}
    >
      <DialogContent
        finalFocus={false}
        className="docs-dialog linked-source"
        aria-describedby={undefined}
        onKeyDown={(e: React.KeyboardEvent) => e.stopPropagation()}
      >
        <DialogTitle>{source.kind === "spreadsheet" ? "Spreadsheet" : "Task list"}</DialogTitle>
        {warning && (
          <p role="alert" className="docs-error">
            {warning}
          </p>
        )}
        <div className="linked-body">
          <NativeEditor source={source} userId={userId} />
        </div>
      </DialogContent>
    </Dialog>
  );
  // Hide the route loader too. The native controller renders no interactive
  // surface in preview mode, and the document keeps its selection.
  const binding = preview.source && (
    <div hidden>
      <NativeEditor source={preview.source} userId={userId} />
    </div>
  );
  return { invoke, close: preview.release, dialog, binding, trigger };
}
