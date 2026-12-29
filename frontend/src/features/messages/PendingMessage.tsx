import { InlineBody } from "@/components/office-references/InlineBody";
import { CircleAlert, Clock3, FileText, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ImageAttachment } from "./ImageAttachment";
import type { Deliveries, Outgoing } from "./delivery";

export function PendingMessage({ item, box }: { item: Outgoing; box: Deliveries }) {
  const failed = item.state === "failed";
  return (
    <article className="im-outgoing" data-state={item.state}>
      <div className="im-bubble">
        {item.parent && (
          <div className="im-quote">
            <strong>{item.parent.senderName}</strong>
            <span>{item.parent.body || item.parent.attachment?.name}</span>
          </div>
        )}
        {item.body && <InlineBody message={item} />}
        {item.file && (
          <>
            <ImageAttachment file={item.file} />
            <div className="im-pending-file">
              <FileText size={15} />
              {item.file.name}
            </div>
          </>
        )}
      </div>
      {item.state !== "sent" && (
        <div className="im-delivery" role={failed ? "alert" : "status"}>
          {failed ? (
            <>
              <CircleAlert size={14} />
              <span>{item.error}</span>
              <Button variant="ghost" size="xs" onClick={() => box.retry(item)}>
                Retry
              </Button>
              <Button variant="ghost" size="xs" onClick={() => box.discard(item)}>
                Discard
              </Button>
            </>
          ) : item.state === "queued" ? (
            <>
              <Clock3 size={12} />
              Queued
              <Button variant="ghost" size="xs" onClick={() => box.discard(item)}>
                Cancel
              </Button>
            </>
          ) : (
            <>
              <LoaderCircle size={12} className="animate-spin" />
              Sending…
            </>
          )}
        </div>
      )}
    </article>
  );
}
