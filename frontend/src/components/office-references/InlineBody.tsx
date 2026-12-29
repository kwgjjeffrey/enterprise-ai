import { Fragment } from "react";
import { Button } from "@/components/ui/button";
import { parts, type MessageText } from "./model";
import { useOpenReference } from "./preview";

function links(body: string) {
  return body.split(/(https?:\/\/[^\s<>"\u0000-\u001f]+)/gi).map((part, index) =>
    index % 2 ? (
      <a key={index} href={part} target="_blank" rel="noreferrer noopener">
        {part}
      </a>
    ) : (
      part
    ),
  );
}

export function InlineBody({ message, comment }: { message: MessageText; comment?: boolean }) {
  const open = useOpenReference();
  return (
    <p dir="auto" data-message-body={comment ? undefined : ""}>
      {parts(message).map((part, i) =>
        typeof part === "string" ? (
          <Fragment key={i}>{comment ? part : links(part)}</Fragment>
        ) : (
          <Button
            key={i}
            variant="link"
            type="button"
            className="office-ref"
            dir="auto"
            onClick={(event) => {
              event.stopPropagation();
              open({ trigger: event.currentTarget, ...part });
            }}
          >
            @{part.label}
          </Button>
        ),
      )}
    </p>
  );
}
