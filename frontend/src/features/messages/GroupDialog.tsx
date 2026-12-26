import { Fragment, useMemo, useRef, useState } from "react";
import { Check, CircleX, Search, X } from "lucide-react";
import { Checkbox } from "@/components/omni/field-controls";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { PersonAvatar } from "@/features/workspace/PersonAvatar";
import type { FormController } from "@/lib/pages/use-form";
import { avatarFor } from "./avatars";
import { useMessaging } from "./mailbox";
import { groupName, search } from "./schema";
import "./group-dialog.css";

const lookup = { ...search, ui: { ...search.ui, label: "Search people", placeholder: "Search" } };
const order = new Intl.Collator("zh-Hans-CN-u-co-pinyin", { sensitivity: "base", numeric: true });
type Props = {
  name: string;
  members: string[];
  change: (patch: { name?: string; memberIds?: string[] }) => void;
  cancel: () => void;
  submit: (name: string) => void;
  pending: boolean;
  blocked?: boolean;
  editing?: boolean;
  testOnly?: boolean;
  error?: string;
  loading?: boolean;
  retry?: () => void;
};

// All projections (directory, selection, submitted roster) share memberIds.
// Filtering never edits membership, including entries outside the current page.
export function GroupDialog({
  name,
  members,
  change,
  cancel,
  submit,
  pending,
  blocked,
  error,
  loading,
  retry,
  editing,
  testOnly,
}: Props) {
  const { directory, testContacts } = useMessaging();
  const [term, setTerm] = useState("");
  const [limit, setLimit] = useState(60);
  const list = useRef<HTMLDivElement>(null);
  const query = useRef<HTMLDivElement>(null);
  const duplicates = useMemo(() => {
    const seen = new Set<string>(),
      repeated = new Set<string>();
    for (const { displayName } of directory.people) {
      if (seen.has(displayName)) repeated.add(displayName);
      seen.add(displayName);
    }
    return repeated;
  }, [directory.people]);
  const selected = new Set(members);
  const tests = new Set(testContacts.map((person) => person.id));
  const mock = testOnly ?? (members.length ? tests.has(members[0]) : undefined);
  const mixed = members.some((id) => tests.has(id) !== mock);
  const matches = useMemo(() => {
    const found = directory.findPeople(term);
    if (term.trim()) return found;
    return [...found].sort((a, b) => {
      const left = directory.initial(a.displayName),
        right = directory.initial(b.displayName);
      return left.localeCompare(right) || order.compare(a.displayName, b.displayName);
    });
  }, [term, directory.findPeople]);
  const shown = matches.filter((person) => mock === undefined || mock === tests.has(person.id));
  const label = (id: string) => directory.lookup.get(id)?.displayName || id;
  const fallback = Array.from(
    members
      .slice(0, 3)
      .map((id) => label(id).split(" · ")[0])
      .join(", "),
  )
    .slice(0, 120)
    .join("");
  const finalName = name.trim() || (!editing ? fallback : "");
  const disabled = pending || blocked || mixed || !members.length || members.length > 99 || !finalName;
  const update = (value: string) => {
    setTerm(value);
    setLimit(60);
    list.current?.scrollTo(0, 0);
  };
  const remove = (id: string) => change({ memberIds: members.filter((member) => member !== id) });
  const add = (id: string) => {
    if (!selected.has(id) && members.length < 99) {
      change({ memberIds: [...members, id] });
      if (term) {
        update("");
        query.current?.querySelector("input")?.focus();
      }
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(open: boolean) => {
        if (!open && !pending) cancel();
      }}
    >
      <DialogContent className="im-group-dialog" showCloseButton={false}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!disabled) submit(finalName);
          }}
        >
          <section className="im-choose" aria-label="Contacts">
            <div
              className="im-member-search"
              ref={query}
              onKeyDown={(event) => {
                if (
                  event.nativeEvent.isComposing ||
                  event.keyCode === 229 ||
                  !(event.target instanceof HTMLInputElement)
                )
                  return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  const first = shown.find((p) => !selected.has(p.id));
                  if (term.trim() && first && !event.repeat) add(first.id);
                } else if (event.key === "ArrowDown") {
                  event.preventDefault();
                  list.current?.querySelector<HTMLInputElement>("input:enabled")?.focus();
                } else if (event.key === "Escape" && term) {
                  event.stopPropagation();
                  event.preventDefault();
                  update("");
                }
              }}
            >
              <Search aria-hidden="true" />
              <SemanticControl
                id="im-members-query"
                field={lookup}
                value={term}
                change={(next) => update(String(next))}
                disabled={pending}
              />
              {term && (
                <Button
                  type="button"
                  size="icon-xs"
                  variant="ghost"
                  aria-label="Clear people search"
                  onClick={() => {
                    update("");
                    query.current?.querySelector("input")?.focus();
                  }}
                >
                  <X />
                </Button>
              )}
            </div>
            <div
              className="im-roster"
              ref={list}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || !(event.target instanceof HTMLInputElement)) return;
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (!event.repeat) event.target.click();
                }
                if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
                event.preventDefault();
                const inputs = Array.from(list.current!.querySelectorAll<HTMLInputElement>("input:enabled"));
                const next = inputs.indexOf(event.target) + (event.key === "ArrowDown" ? 1 : -1);
                if (next < 0) query.current?.querySelector("input")?.focus();
                else inputs[next]?.focus();
              }}
            >
              {shown.slice(0, limit).map((person, i) => {
                const { id, displayName, avatarUrl } = person;
                const checked = selected.has(id);
                const letter = directory.initial(displayName);
                const header = !term && (!i || directory.initial(shown[i - 1].displayName) !== letter);
                return (
                  <Fragment key={id}>
                    {header && (
                      <div className="im-index-letter" aria-hidden="true">
                        {letter}
                      </div>
                    )}
                    <label className="im-choice">
                      <span className="im-check">
                        <Checkbox
                          aria-label={displayName + " @" + id}
                          checked={checked}
                          disabled={pending || (!checked && members.length >= 99)}
                          onChange={(on) => (on ? add(id) : remove(id))}
                        />
                        {checked && <Check aria-hidden="true" />}
                      </span>
                      <PersonAvatar size={34} name={displayName} src={avatarFor(id, avatarUrl)} />
                      <span className="im-person-name" title={displayName + " @" + id}>
                        {displayName}
                        {(term || duplicates.has(displayName)) && <small>@{id}</small>}
                      </span>
                    </label>
                  </Fragment>
                );
              })}
              {shown.length > limit && (
                <Button type="button" variant="ghost" size="sm" onClick={() => setLimit(limit + 60)}>
                  Show more
                </Button>
              )}
              {loading && (
                <p className="im-hint" role="status">
                  Loading people…
                </p>
              )}
              {!shown.length && !loading && !error && (
                <p className="im-hint">{directory.indexing ? "Searching…" : "No people found"}</p>
              )}
            </div>
          </section>
          <div className="im-roster-title">
            <DialogTitle className="im-group-title">{editing ? "Edit group" : "New group"}</DialogTitle>
            <span aria-live="polite">{members.length} selected</span>
          </div>
          <DialogDescription className="sr-only">Members can read the full group history.</DialogDescription>
          <section className="im-picked" aria-label="Selected members">
            {members.map((id) => (
              <div key={id} className="im-selected">
                <PersonAvatar
                  name={label(id)}
                  size={34}
                  src={avatarFor(id, directory.lookup.get(id)?.avatarUrl)}
                />
                <span className="im-person-name" title={label(id) + " @" + id}>
                  {label(id)}
                  {duplicates.has(label(id)) && <small>@{id}</small>}
                </span>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={pending}
                  aria-label={"Remove " + label(id) + (duplicates.has(label(id)) ? " @" + id : "")}
                  onClick={() => remove(id)}
                >
                  <CircleX aria-hidden="true" />
                </Button>
              </div>
            ))}
          </section>
          <footer className="im-group-footer">
            {error && (
              <p role="alert">
                {error}{" "}
                {retry && (
                  <Button type="button" variant="ghost" onClick={retry}>
                    Retry
                  </Button>
                )}
              </p>
            )}
            {mixed && <p role="alert">Test contacts and colleagues need separate chats.</p>}
            <SemanticControl
              id="im-new-name"
              field={{
                ...groupName,
                ui: {
                  ...groupName.ui,
                  label: "Group name",
                  placeholder: editing ? "Group name" : "Group name (optional)",
                },
              }}
              value={name}
              change={(v) => change({ name: String(v) })}
              disabled={pending}
            />
            <div className="im-group-actions">
              <Button type="button" variant="secondary" onClick={cancel} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={disabled}>
                {editing ? "Save changes" : "Create group"}
              </Button>
            </div>
          </footer>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function NewGroup({
  form,
  show,
  error,
  loading,
  retry,
}: {
  form: FormController;
  show: (open: boolean) => void;
  error?: string;
  loading: boolean;
  retry: () => void;
}) {
  return (
    <GroupDialog
      name={String(form.values.name)}
      members={form.values.memberIds as string[]}
      pending={form.pending || !form.ready}
      error={form.error || error}
      loading={loading}
      retry={error ? retry : undefined}
      change={form.change}
      cancel={() => show(false)}
      submit={(name) => void form.run("create", { kind: "group", name }).catch(() => {})}
    />
  );
}
