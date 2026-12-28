import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ReferenceContent } from "@/features/chat/ReferenceContent";
import { plain } from "@/features/chat/reference-content";
import { objectDocument, type ObjectData } from "@/features/chat/semantic-objects";
import { calendarLabel } from "@/features/chat/object-search";
import { useChatDraft } from "@/features/chat/draft-context";
import type { AssetEntry } from "@/features/semantics/tree";
import { request, ApiError } from "@/lib/api";
import type { Preview } from "./preview";

async function read(path: string, signal: AbortSignal): Promise<ObjectData> {
  const options = { signal, cache: "no-store" as const };
  const prefix = "sem://assets/";
  if (path.startsWith(prefix)) {
    const { assets } = await request<{ assets: AssetEntry[] }>("/api/semantics/catalog", options);
    const name = decodeURIComponent(path.slice(prefix.length));
    const asset = assets.find((row) => row.asset_path === name);
    if (!asset) throw new ApiError("Unavailable", 404);
    return {
      type: "asset",
      path,
      name: asset.display_name,
      kind: asset.type,
      description: asset.description,
      address: name,
    };
  }
  return request<ObjectData>("/api/objects/view?" + new URLSearchParams({ path }), {
    ...options, headers: {"X-Client-Time-Zone": Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"},
  });
}

// Never treat a shared label or address as a navigation URL. Use only an
// authorized response and explicit destinations inside this application.
function destination(data: ObjectData) {
  const [, , , , id] = data.path.split("/");
  if (!id) return;
  const key = encodeURIComponent(decodeURIComponent(id));
  switch (data.type) {
    case "document":
      return "/docs/" + key;
    case "taskList":
    case "task":
      return "/tasks/" + key + (data.taskId ? "?taskId=" + encodeURIComponent(plain(data.taskId)) : "");
    case "workbook":
      return "/sheets/" + key;
    case "person":
      return "/people/" + key;
    case "chat":
      return "/messages/" + key;
    case "message":
      return "/messages/" + key + "?at=" + Number(data.seq);
    case "candidate":
      return "/recruitment/talent/" + key;
    case "job":
      return "/recruitment/jobs/" + key;
    case "application": {
      const candidate = data.links?.candidate?.split("/").at(-1);
      return candidate ? "/recruitment/applications/" + key + "/talent/" + encodeURIComponent(candidate) : undefined;
    }
    case "event": {
      const params = new URLSearchParams({ id: decodeURIComponent(key) });
      if (data.startDate) params.set("date", String(data.startDate));
      if (data.timeZone) params.set("zone", String(data.timeZone));
      return "/calendar?" + params;
    }
  }
}

export default function PreviewDialog({ target, close }: { target: Preview; close: () => void }) {
  const { insert } = useChatDraft();
  const [data, setData] = useState<ObjectData>();
  const [error, setError] = useState<"unavailable" | "retry">();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    void read(target.path, signal)
      .then((item) => {
        if (!signal.aborted) setData(item);
      })
      .catch((cause) => {
        if (!signal.aborted)
          setError(
            cause instanceof ApiError && [400, 401, 403, 404, 410].includes(cause.status)
              ? "unavailable"
              : "retry",
          );
      });
    return () => controller.abort();
  }, [target.path, attempt]);
  const to = data && destination(data);
  return (
    <Dialog
      open
      onOpenChange={(open: boolean) => {
        if (!open) close();
      }}
    >
      <DialogContent
        className="max-h-[82dvh] grid-rows-[auto_minmax(0,1fr)_auto] sm:max-w-xl"
        finalFocus={target.trigger}
        aria-describedby={undefined}
      >
        <DialogTitle className="break-words pr-9">
          {data?.type === "calendar" ? calendarLabel(plain(data.name)) : (data && (plain(data.title) || plain(data.name))) || target.label}
        </DialogTitle>
        <div className="min-w-0 overflow-auto whitespace-normal [overflow-wrap:anywhere]">
          {data ? (
            data.type === "asset" ? (
              <>
                <p>{plain(data.description)}</p>
                <p className="mt-2 text-xs text-muted-foreground">
                  {plain(data.kind)} · {plain(data.address)}
                </p>
              </>
            ) : (
              <ReferenceContent data={data} preview />
            )
          ) : error === "unavailable" ? (
            <p role="alert">You don’t have access to this item, or it’s no longer available.</p>
          ) : error ? (
            <div role="alert" className="flex items-center justify-between">
              Couldn’t load this item.
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  setError(undefined);
                  setAttempt((n) => n + 1);
                }}
              >
                Retry
              </Button>
            </div>
          ) : (
            <p role="status">Loading preview…</p>
          )}
        </div>
        {data?.type === "calendar" && (
          <Button size="sm" className="justify-self-end" onClick={() => {
            close();
            insert(objectDocument({type:"calendar", path:data.path, name:calendarLabel(plain(data.name))}));
          }}>Reference calendar</Button>
        )}
        {to && (
          <Button size="sm" className="justify-self-end" render={<Link to={to} onClick={close} />}>
            Open <ArrowUpRight />
          </Button>
        )}
      </DialogContent>
    </Dialog>
  );
}
