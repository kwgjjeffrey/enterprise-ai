import { useEffect, useState, type RefObject } from "react";
import { Pencil, UserRound } from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { message, type Cell } from "./model";
import { bookFields } from "./schema";
import type { Review } from "./store";
import type { WorkbookController } from "./use-workbook";

const labels = {
  rename: ["Rename spreadsheet", "The new title is visible to everyone with access.", "Rename"],
  addTab: ["Add worksheet", "Give the new worksheet a unique name.", "Add sheet"],
  renameTab: ["Rename worksheet", "Formulas that refer directly to this sheet will update.", "Rename"],
  deleteTab: ["Delete worksheet?", "All data on this worksheet will be permanently removed.", "Delete worksheet"],
  archive: [
    "Move spreadsheet to trash?",
    "Collaborators lose access until you restore this workbook.",
    "Move to trash",
  ],
  share: ["Share spreadsheet", "Give someone access to all worksheets in this workbook.", "Save access"],
  paste: ["Paste values", "Separate columns with tabs. Each line starts a new row.", "Paste"],
  review: [
    "Review unsaved cells",
    "Compare your pending changes with the latest saved workbook.",
    "Keep my changes",
  ],
};
export type Panel = keyof typeof labels;

function Sharing({ c }: { c: WorkbookController }) {
  const { book, form, choices, people, values } = c;
  return (
    <>
      <label htmlFor="sheet-person">Collaborator</label>
      <SemanticControl
        id="sheet-person"
        field={bookFields.userId}
        choices={choices}
        value={values.userId}
        disabled={form.pending || !choices.length}
        change={(userId) => {
          const member = book?.members.find((m) => m.id === userId);
          form.change({ userId, role: member?.role ?? "viewer" });
        }}
      />
      {people.loading ? (
        <span role="status">Loading people…</span>
      ) : people.error ? (
        <div role="alert">
          {people.error}
          <Button size="sm" variant="link" onClick={people.retry}>
            Retry
          </Button>
        </div>
      ) : (
        !choices.length && <span>No other accounts available.</span>
      )}
      <label htmlFor="sheet-role">Access</label>
      <SemanticControl
        id="sheet-role"
        field={bookFields.role}
        value={values.role}
        disabled={form.pending || !values.userId}
        change={(role) => form.change({ role })}
      />
      <div className="sheet-people" aria-label="People with access">
        <div>
          <UserRound />
          <strong>{book!.ownerName}</strong>
          <span>Owner</span>
        </div>
        {book!.members.map((member) => (
          <div key={member.id}>
            <UserRound />
            <strong>{member.name}</strong>
            <span>{member.role === "editor" ? "Editor" : "Viewer"}</span>
            <Button
              size="icon-xs"
              variant="ghost"
              aria-label={"Edit access for " + member.name}
              type="button"
              onClick={() => form.change({ userId: member.id, role: member.role })}
            >
              <Pencil />
            </Button>
          </div>
        ))}
      </div>
    </>
  );
}

function description(cell: Cell) {
  const style = Object.entries(cell.style)
    .map(([key, value]) => (value === true ? key : key + " " + value))
    .join(", ");
  return (cell.input || "Empty") + (style ? " · " + style : "");
}

export function WorkbookDialog({
  c,
  panel,
  close,
  target,
}: {
  c: WorkbookController;
  panel: Panel;
  close: (saved?: boolean) => void;
  target: RefObject<HTMLElement | null>;
}) {
  const { form, values, store, tab, book } = c;
  const [review, setReview] = useState<Review>();
  const [resolving, setResolving] = useState(false);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState("");
  useEffect(() => {
    if (panel !== "review") return;
    let live = true;
    void store
      .review()
      .then((next) => {
        if (live) setReview(next);
      })
      .catch((error) => {
        if (live) setError(message(error));
      });
    return () => {
      live = false;
    };
  }, [panel, store]);
  const [title, hint, action] = labels[panel];
  const critical = panel === "archive" || panel === "deleteTab" || (panel === "share" && values.role === "remove");
  const entry = panel === "rename" || panel === "addTab" || panel === "renameTab";
  const disabled =
    resolving ||
    form.pending ||
    (entry && !values.name.trim()) ||
    (panel === "paste" && !values.pasteText) ||
    (panel === "share" &&
      (!values.userId || (values.role === "remove" && !book!.members.some((m) => m.id === values.userId)))) ||
    (panel === "review" && (!review?.sameTabs || review.snapshot.role === "viewer"));
  async function resolveChanges(keep: boolean) {
    if (!review || resolving) return;
    setResolving(true);
    try {
      await store.resolve(review, keep);
      close(keep);
    } catch (error) {
      setError(message(error));
      setResolving(false);
    }
  }
  async function submit() {
    if (disabled) return;
    try {
      if (panel === "review") return resolveChanges(true);
      else await form.run(panel);
      close(true);
    } catch (error) {
      setError(message(error));
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open: boolean) => {
        if (!open && !form.pending && !resolving) close();
      }}
    >
      <DialogContent className="sheet-dialog" finalFocus={target}>
        <DialogHeader className="pr-6">
          <DialogTitle className="font-semibold">{title}</DialogTitle>
          <DialogDescription className="sheet-description">{hint}</DialogDescription>
        </DialogHeader>
        <form
          id="sheet-dialog-form"
          className="sheet-fields"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          {entry && (
            <>
              <label htmlFor="sheet-name">{panel === "rename" ? "Workbook title" : "Worksheet name"}</label>
              <SemanticControl
                field={panel === "rename" ? bookFields.name : { ...bookFields.name, maxLength: 31 }}
                id="sheet-name"
                autoFocus
                value={values.name}
                change={(name) => {
                  setError("");
                  form.change({ name });
                }}
                disabled={form.pending}
              />
            </>
          )}
          {panel === "share" && <Sharing c={c} />}
          {panel === "paste" && (
            <>
              <label htmlFor="sheet-paste">Start at {c.addr}</label>
              <SemanticControl
                field={bookFields.pasteText}
                id="sheet-paste"
                autoFocus
                value={values.pasteText}
                disabled={form.pending}
                change={(pasteText) => form.change({ pasteText })}
              />
            </>
          )}
          {panel === "deleteTab" && <strong>{tab?.name}</strong>}
          {panel === "archive" && <strong>{book!.title}</strong>}
          {panel === "review" &&
            (!review ? (
              !error && <span role="status">Loading saved values…</span>
            ) : (
              <>
                {!review.sameTabs && (
                  <p role="alert">
                    Worksheet names or tabs changed. Copy your edits before loading the saved version.
                  </p>
                )}
                {review.rows.length > 40 && (
                  <div className="sheet-pages">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={!offset}
                      onClick={() => setOffset(offset - 40)}
                    >
                      Previous
                    </Button>
                    {offset + 1}–{Math.min(offset + 40, review.rows.length)} of {review.rows.length}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={offset + 40 >= review.rows.length}
                      onClick={() => setOffset(offset + 40)}
                    >
                      Next
                    </Button>
                  </div>
                )}
                <div key={offset} className="sheet-review">
                  {review.rows.slice(offset, offset + 40).map(({ local, latest, sheet }) => (
                    <section key={local.tabId + local.address}>
                      <strong>
                        {sheet} · {local.address}
                      </strong>
                      <div>
                        <span>Saved</span>
                        <code>{description(latest)}</code>
                      </div>
                      <div>
                        <span>Yours</span>
                        <code>{description(local)}</code>
                      </div>
                    </section>
                  ))}
                </div>
              </>
            ))}
          {(form.error || error) && (
            <p role="alert" className="sheet-error">
              {form.error || error}
            </p>
          )}
        </form>
        <DialogFooter className="sheet-dialog-footer">
          {panel === "review" && review ? (
            <Button variant="outline" disabled={resolving} onClick={() => void resolveChanges(false)}>
              Use saved version
            </Button>
          ) : (
            <Button variant="outline" disabled={form.pending} onClick={() => close()}>
              Cancel
            </Button>
          )}
          <Button
            type="submit"
            form="sheet-dialog-form"
            variant={critical ? "destructive" : "default"}
            disabled={disabled}
          >
            {panel === "share" && values.role === "remove" ? "Remove access" : action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
