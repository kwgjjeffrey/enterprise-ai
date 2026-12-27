import { InlineComposer } from "@/components/office-references/InlineComposer";
import { InlineBody } from "@/components/office-references/InlineBody";
import type { InlineSpan } from "@/components/office-references/model";
import { useEffect, useState } from "react";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CornerUpLeft,
  History,
  Link2,
  MessageSquare,
  X,
} from "lucide-react";
import { SemanticControl } from "@/components/semantic-control";
import { Button } from "@/components/ui/button";
import type { FormController } from "@/lib/pages/use-form";
import { useApi } from "@/lib/api";
import { type Comment, type DocumentInfo, type Result, type Version } from "./network";
import { userColor } from "./presence";
import type { CommentTarget, Draft } from "./annotations";

export type Panel = "comments" | "history" | "outline";
export type Modal = "share" | "rename" | "edit" | "replace" | "link" | "restore" | "archive" | "discard";

export function DateStamp({ value }: { value: number }) {
  return (
    <time dateTime={new Date(value).toISOString()} title={new Date(value).toLocaleString()}>
      {new Date(value).toLocaleString("en", {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}
    </time>
  );
}

export function Avatar({ userId, name }: { userId: string; name: string }) {
  return (
    <span className="docs-avatar" style={{ backgroundColor: userColor(userId) }} title={name}>
      {name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((word) => Array.from(word)[0])
        .join("")
        .toLocaleUpperCase()}
    </span>
  );
}

export function CopyLink({ id }: { id: string }) {
  const [status, setStatus] = useState<"ready" | "copied" | "manual">("ready");
  const link = window.location.origin + "/docs/" + id;
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus("ready"), 2200);
    return () => window.clearTimeout(timer);
  }, [status]);
  return status === "manual" ? (
    <a href={link} className="docs-copy-link">
      {link}
    </a>
  ) : (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(link);
          setStatus("copied");
        } catch {
          setStatus("manual");
        }
      }}
    >
      {status === "copied" ? (
        <>
          <Check />
          Copied
        </>
      ) : (
        <>
          <Link2 />
          Copy link
        </>
      )}
    </Button>
  );
}

export function DocField({
  form,
  name,
  label,
  autoFocus,
  required,
  disabled,
}: {
  form: FormController;
  name: string;
  label: string;
  autoFocus?: boolean;
  required?: boolean;
  disabled?: boolean;
}) {
  const field = form.view.params.properties[name];
  return (
    <div className="docs-field">
      <label htmlFor={"docs-" + name}>{label}</label>
      <SemanticControl
        id={"docs-" + name}
        field={field}
        value={form.values[name]}
        autoFocus={autoFocus}
        required={required}
        disabled={form.pending || disabled}
        change={(value) => form.change({ [name]: value })}
        choices={field.ui?.optionsFrom ? form.getOptions()[field.ui.optionsFrom] : undefined}
      />
    </div>
  );
}

export function SharePanel({
  form,
  info,
  directoryError,
  retry,
}: {
  form: FormController;
  info: DocumentInfo;
  directoryError?: string;
  retry: () => void;
}) {
  const owner = info.role === "owner" && !info.archived;
  const selected = info.members.find((member) => member.userId === form.values.personId);
  return (
    <>
      {owner && (
        <form
          className="docs-form"
          onSubmit={(event) => {
            event.preventDefault();
            form.invoke("share");
          }}
        >
          <div className="docs-share-fields">
            <DocField form={form} name="personId" label="Person" disabled={Boolean(directoryError)} />
            <DocField form={form} name="role" label="Access" required />
          </div>
          {directoryError && (
            <p role="alert" className="docs-error">
              {directoryError}{" "}
              <Button variant="link" size="xs" onClick={retry} type="button">
                Retry
              </Button>
            </p>
          )}
          {selected?.role === "owner" && <p className="docs-error">The owner always has full access.</p>}
          {form.error && (
            <p className="docs-error" role="alert">
              {form.error}
            </p>
          )}
          <div className="docs-actions">
            <Button
              type="submit"
              disabled={
                form.pending ||
                !form.values.personId ||
                selected?.role === "owner" ||
                form.values.role === selected?.role ||
                (form.values.role === "remove" && !selected)
              }
            >
              {form.values.role === "remove"
                ? "Remove access"
                : selected
                  ? "Update access"
                  : "Share document"}
            </Button>
          </div>
        </form>
      )}
      <div className="docs-audience" aria-label="People with access">
        {info.members.map((member) => (
          <div key={member.userId} className="docs-person">
            <Avatar userId={member.userId} name={member.name} />
            <span>
              {member.name}
              <small>
                {member.role === "owner" ? "Owner" : member.role === "editor" ? "Can edit" : "Can view"}
              </small>
            </span>
            {owner && member.role !== "owner" && (
              <Button
                size="sm"
                variant="ghost"
                disabled={form.pending}
                aria-label={"Change access for " + member.name}
                onClick={() => form.change({ personId: member.userId, role: member.role })}
              >
                Change
              </Button>
            )}
          </div>
        ))}
      </div>
      <div className="docs-actions">
        <CopyLink id={info.id} />
      </div>
    </>
  );
}

export function PanelHeader({ name, close }: { name: Panel; close: () => void }) {
  return (
    <div className="docs-panel-heading">
      <h2>{name === "history" ? "Version history" : name === "comments" ? "Comments" : "Outline"}</h2>
      <Button variant="ghost" size="icon-sm" aria-label="Close panel" onClick={close}>
        <X />
      </Button>
    </div>
  );
}

function LoadError({ error, retry }: { error: string; retry: () => void }) {
  return (
    <div className="docs-error" role="alert">
      {error}
      <Button type="button" variant="link" onClick={retry}>
        Retry
      </Button>
    </div>
  );
}

type CommentReferences = {
  references?: InlineSpan[];
  changeReferences: (refs?: InlineSpan[]) => void;
};

export function CommentForm({
  references,
  changeReferences,
  form,
  quote,
  dismiss,
  anchor,
}: CommentReferences & {
  form: FormController;
  quote: string;
  dismiss?: (save: boolean) => void;
  anchor?: (value: string | null) => void;
}) {
  return (
    <form
      className="docs-form docs-comment-form"
      aria-label={dismiss ? "Comment on selection" : "Add a comment"}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || form.pending) return;
        if (event.key === "Escape" && dismiss) {
          event.preventDefault();
          event.stopPropagation();
          dismiss(true);
        }
        if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          if (String(form.values.comment).trim()) form.invoke("comment");
        }
      }}
      onSubmit={(event) => {
        event.preventDefault();
        form.invoke("comment");
      }}
    >
      {quote && <blockquote>{quote}</blockquote>}
      <InlineComposer
        label="Comment"
        multiline
        placeholder="Add a comment…"
        maxLength={form.view.params.properties.comment.maxLength}
        autoFocus={Boolean(dismiss)}
        value={{ body: String(form.values.comment || ""), references }}
        disabled={form.pending}
        change={next => {
          anchor?.(next.body ? quote : null);
          changeReferences(next.references);
          form.change({ comment: next.body });
        }}
      />
      <div className="docs-actions">
        {dismiss && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={form.pending}
            onClick={() => dismiss(false)}
          >
            Cancel
          </Button>
        )}
        <Button size="sm" type="submit" disabled={form.pending || !String(form.values.comment).trim()}>
          Post comment
        </Button>
      </div>
    </form>
  );
}

export function CommentsPanel({
  references,
  changeReferences,
  form,
  comments,
  quote,
  editable,
  resolve,
  resolving,
  drafts,
  active,
  located,
  reveal,
  resume,
  discard,
  anchor,
}: CommentReferences & {
  form: FormController;
  comments: ReturnType<typeof useApi<{ items: Comment[] }>>;
  quote: string;
  editable: boolean;
  resolve: (comment: Comment) => void;
  resolving: boolean;
  drafts: Map<string, Draft>;
  active: string | null;
  located: Set<string>;
  reveal: (id: string) => void;
  resume: (target: CommentTarget) => void;
  discard: (key: string) => void;
  anchor: (quote: string | null) => void;
}) {
  return (
    <>
      {editable && <CommentForm form={form} quote={quote} anchor={anchor} references={references} changeReferences={changeReferences} />}
      <div className="docs-panel-items">
        {editable &&
          Array.from(drafts, ([key, { target, body, references }]) => (
            <article key={key} className="docs-comment" aria-label="Unsent comment">
              <strong>Draft</strong>
              {target.quote && <blockquote>{target.quote}</blockquote>}
              <InlineBody message={{ body, references }} comment />
              <div className="docs-actions">
                <Button size="xs" variant="ghost" disabled={form.pending} onClick={() => discard(key)}>
                  Discard draft
                </Button>
                <Button size="xs" variant="outline" disabled={form.pending} onClick={() => resume(target)}>
                  Resume draft
                </Button>
              </div>
            </article>
          ))}
        {comments.error ? (
          <LoadError error={comments.error} retry={comments.retry} />
        ) : comments.loading ? (
          <p role="status">Loading comments…</p>
        ) : comments.data?.items.length ? (
          comments.data.items.map((item) => (
            <article
              className="docs-comment"
              key={item.id}
              data-resolved={item.resolved}
              data-comment-id={item.id}
              data-active={!item.resolved && active === item.id}
            >
              <div className="docs-person">
                <Avatar userId={item.actorId} name={item.name} />
                <span>
                  {item.name}
                  <small>
                    <DateStamp value={item.createdAt} />
                  </small>
                </span>
                {editable && (
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    disabled={resolving}
                    aria-label={item.resolved ? "Reopen comment" : "Resolve comment"}
                    title={item.resolved ? "Reopen comment" : "Resolve comment"}
                    onClick={() => resolve(item)}
                  >
                    {item.resolved ? <CornerUpLeft /> : <Check />}
                  </Button>
                )}
              </div>
              {item.quote && (
                <blockquote>
                  {located.has(item.id) ? (
                    <Button
                      size="xs"
                      variant="link"
                      className="docs-locate"
                      title="Show in document"
                      aria-label={"Show in document: " + item.quote}
                      onClick={() => reveal(item.id)}
                    >
                      {item.quote}
                    </Button>
                  ) : (
                    item.quote
                  )}
                </blockquote>
              )}
              <InlineBody message={item} comment />
              {item.resolved && <small>Resolved</small>}
            </article>
          ))
        ) : (
          <div className="docs-empty">
            <MessageSquare size={22} />
            No comments yet
          </div>
        )}
      </div>
    </>
  );
}

const versionLabels: Record<string, string> = {
  create: "Created",
  edit: "Edited",
  restore: "Restored",
  rename: "Renamed",
  append: "Appended text",
  replaceText: "Replaced phrase",
  replace: "Replaced content",
  archive: "Archived",
  reopen: "Reopened",
};

export function HistoryPanel({
  form,
  history,
  path,
  info,
  restore,
  before,
  navigate,
  editable,
}: {
  form: FormController;
  history: ReturnType<typeof useApi<Result<Version>>>;
  path: string;
  info: DocumentInfo;
  restore: (button: HTMLButtonElement) => void;
  before: number[];
  navigate: (values: number[]) => void;
  editable: boolean;
}) {
  const revision = Number(form.values.version);
  const preview = useApi<{ title: string; text: string }>(
    revision > 0 ? path + "/versions?revision=" + revision : null,
  );
  const items = history.data?.items ?? [];
  if (revision > 0)
    return (
      <>
        <div className="docs-history-nav">
          <Button size="sm" variant="ghost" onClick={() => form.change({ version: 0 })}>
            <ChevronLeft />
            All versions
          </Button>
          <small>Version {revision}</small>
        </div>
        <div className="docs-panel-items">
          {preview.error ? (
            <LoadError error={preview.error} retry={preview.retry} />
          ) : preview.loading ? (
            <p role="status">Loading version…</p>
          ) : (
            <div className="docs-version-text">
              <h3>{preview.data?.title}</h3>
              <p>{preview.data?.text || "Empty document"}</p>
            </div>
          )}
        </div>
        {editable && revision < info.revision && (
          <div className="docs-actions docs-restore">
            <Button
              size="sm"
              disabled={!preview.data || form.pending}
              onClick={(event) => restore(event.currentTarget)}
            >
              <History />
              Restore version
            </Button>
          </div>
        )}
      </>
    );
  return (
    <>
      <div className="docs-panel-items">
        {history.error ? (
          <LoadError error={history.error} retry={history.retry} />
        ) : history.loading ? (
          <p role="status">Loading versions…</p>
        ) : (
          items.map((item) => (
            <Button
              key={item.revision}
              className="docs-version"
              variant="ghost"
              onClick={() => form.change({ version: item.revision })}
            >
              <span>
                <strong>Version {item.revision}</strong>
                {item.revision === info.revision && <small>Current</small>}
              </span>
              <span>
                {versionLabels[item.kind] ?? item.kind} · {item.name}
              </span>
              <DateStamp value={item.changedAt} />
            </Button>
          ))
        )}
      </div>
      {(history.data?.more || before.length > 0) && (
        <div className="docs-history-nav">
          <Button
            variant="ghost"
            size="sm"
            disabled={!before.length}
            onClick={() => navigate(before.slice(0, -1))}
          >
            <ChevronLeft />
            Newer
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={!history.data?.more}
            onClick={() => navigate([...before, items[items.length - 1].revision])}
          >
            Older
            <ChevronRight />
          </Button>
        </div>
      )}
    </>
  );
}
